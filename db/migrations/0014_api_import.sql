-- Import rules, staging, review, commit and rollback.

-- Rules ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION finance.check_rule(p_ws uuid, p_name text, p_conditions jsonb, p_actions jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_tags jsonb;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) = 0 OR length(p_name) > 120 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF jsonb_typeof(p_conditions) <> 'object' OR jsonb_typeof(p_actions) <> 'object' THEN
    RAISE EXCEPTION 'rule_parts_must_be_objects' USING ERRCODE = 'LF400';
  END IF;
  v_tags := CASE WHEN jsonb_typeof(p_actions->'tags') = 'array' THEN p_actions->'tags' ELSE '[]'::jsonb END;
  IF coalesce(p_actions->>'category_account_id', '') = '' AND coalesce(p_actions->>'payee_id', '') = ''
     AND coalesce(p_actions->>'contact_id', '') = '' AND jsonb_array_length(v_tags) = 0
     AND coalesce(p_actions->>'description', '') = '' THEN
    RAISE EXCEPTION 'rule_needs_an_action' USING ERRCODE = 'LF400';
  END IF;
  IF (p_actions->>'category_account_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM finance.account a WHERE a.id = (p_actions->>'category_account_id')::uuid AND a.workspace_id = p_ws
         AND NOT a.is_placeholder AND a.closed_on IS NULL) THEN
    RAISE EXCEPTION 'unknown_account' USING ERRCODE = 'LF400';
  END IF;
  IF (p_actions->>'payee_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM finance.payee p WHERE p.id = (p_actions->>'payee_id')::uuid AND p.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_payee' USING ERRCODE = 'LF400';
  END IF;
  IF (p_actions->>'contact_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM core.contact c WHERE c.id = (p_actions->>'contact_id')::uuid AND c.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_contact' USING ERRCODE = 'LF400';
  END IF;
END $$;

CREATE FUNCTION api.rule_create(p_workspace_id uuid, p_name text, p_priority int, p_conditions jsonb, p_actions jsonb, p_ctx jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM finance.check_rule(p_workspace_id, p_name, p_conditions, p_actions);
  INSERT INTO finance.import_rule (workspace_id, name, priority, conditions, actions)
  VALUES (p_workspace_id, btrim(p_name), coalesce(p_priority, 100), p_conditions, p_actions) RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.rule_created', 'rule', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN invalid_text_representation OR foreign_key_violation THEN
  RAISE EXCEPTION 'invalid_rule' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.rule_update(p_workspace_id uuid, p_rule_id uuid, p_name text, p_priority int, p_active boolean,
                                 p_conditions jsonb, p_actions jsonb, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  PERFORM finance.check_rule(p_workspace_id, p_name, p_conditions, p_actions);
  UPDATE finance.import_rule SET name = btrim(p_name), priority = coalesce(p_priority, 100), active = coalesce(p_active, true),
         conditions = p_conditions, actions = p_actions, updated_at = now()
   WHERE id = p_rule_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.rule_updated', 'rule', p_rule_id, '{}'::jsonb);
EXCEPTION WHEN invalid_text_representation OR foreign_key_violation THEN
  RAISE EXCEPTION 'invalid_rule' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.rule_delete(p_workspace_id uuid, p_rule_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM finance.import_rule WHERE id = p_rule_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.rule_deleted', 'rule', p_rule_id, '{}'::jsonb);
END $$;

CREATE FUNCTION api.rule_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, name text, priority int, active boolean, conditions jsonb, actions jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT r.id, r.name, r.priority, r.active, r.conditions, r.actions
  FROM finance.import_rule r WHERE r.workspace_id = p_workspace_id ORDER BY r.priority, r.created_at
$$;

-- Which category was used for similar statement rows before (learned from committed imports).
CREATE FUNCTION api.import_history(p_workspace_id uuid, p_keys text[])
RETURNS TABLE (merchant_key text, account_id uuid, n bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.merchant_key, p.account_id, count(*)
  FROM finance.transaction t
  JOIN finance.posting p ON p.transaction_id = t.id
  JOIN finance.account a ON a.id = p.account_id AND a.kind IN ('expense', 'income')
  WHERE t.workspace_id = p_workspace_id AND t.status <> 'void' AND t.merchant_key = ANY (p_keys)
  GROUP BY t.merchant_key, p.account_id
$$;

-- Staging -----------------------------------------------------------------------------------------------------------
-- p_rows: [{row_no, booking_date, value_date, description, amount_minor, external_id, fingerprint, merchant_key, raw, proposal}]
CREATE FUNCTION api.import_stage(p_workspace_id uuid, p_user_id uuid, p_account_id uuid, p_file_id uuid, p_filename text,
                                 p_format text, p_currency text, p_options jsonb, p_rows jsonb, p_warnings jsonb, p_ctx jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_acc finance.account%ROWTYPE; v_batch uuid; r record; v_cand uuid;
BEGIN
  SELECT * INTO v_acc FROM finance.account a WHERE a.id = p_account_id AND a.workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'account_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_acc.kind NOT IN ('asset', 'liability') OR v_acc.is_placeholder OR v_acc.closed_on IS NOT NULL THEN
    RAISE EXCEPTION 'statement_account_must_be_an_open_asset_or_liability' USING ERRCODE = 'LF400';
  END IF;
  IF v_acc.currency IS NOT NULL AND v_acc.currency::text <> p_currency THEN RAISE EXCEPTION 'currency_mismatch' USING ERRCODE = 'LF400'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'no_rows_to_import' USING ERRCODE = 'LF400'; END IF;
  IF jsonb_array_length(p_rows) > 5000 THEN RAISE EXCEPTION 'too_many_rows' USING ERRCODE = 'LF400'; END IF;
  IF p_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM core.file f WHERE f.id = p_file_id AND f.workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'LF404';
  END IF;

  INSERT INTO finance.import_batch (workspace_id, account_id, file_id, filename, format, currency, options, warnings, created_by)
  VALUES (p_workspace_id, p_account_id, p_file_id, left(p_filename, 255), p_format, p_currency, coalesce(p_options, '{}'::jsonb),
          coalesce(p_warnings, '[]'::jsonb), p_user_id)
  RETURNING id INTO v_batch;

  INSERT INTO finance.staged_transaction (batch_id, workspace_id, row_no, booking_date, value_date, description, amount_minor,
                                          currency, external_id, fingerprint, merchant_key, raw, proposal)
  SELECT v_batch, p_workspace_id, (e.elem->>'row_no')::int, (e.elem->>'booking_date')::date, nullif(e.elem->>'value_date', '')::date,
         left(btrim(e.elem->>'description'), 1000), (e.elem->>'amount_minor')::bigint, p_currency, nullif(e.elem->>'external_id', ''),
         e.elem->>'fingerprint', coalesce(e.elem->>'merchant_key', ''), coalesce(e.elem->'raw', '{}'::jsonb), coalesce(e.elem->'proposal', '{}'::jsonb)
  FROM jsonb_array_elements(p_rows) AS e(elem);

  -- the same statement row twice in one file (same bank id): keep the first
  UPDATE finance.staged_transaction s SET dup_kind = 'exact', decision = 'skip'
    FROM (SELECT x.id, row_number() OVER (PARTITION BY x.fingerprint ORDER BY x.row_no) AS rn
            FROM finance.staged_transaction x WHERE x.batch_id = v_batch) d
   WHERE s.id = d.id AND d.rn > 1;

  -- exact duplicates: this statement row was imported before
  UPDATE finance.staged_transaction s SET dup_kind = 'exact', decision = 'skip', match_transaction_id = t.id
    FROM finance.transaction t
   WHERE s.batch_id = v_batch AND s.dup_kind IS NULL AND t.workspace_id = p_workspace_id
     AND t.import_fingerprint = s.fingerprint AND t.status <> 'void';

  -- possible matches: a hand-entered transaction with the same amount on this account within 4 days (one to one)
  FOR r IN SELECT s.id, s.booking_date, s.amount_minor FROM finance.staged_transaction s
            WHERE s.batch_id = v_batch AND s.dup_kind IS NULL ORDER BY s.row_no LOOP
    SELECT t.id INTO v_cand
      FROM finance.transaction t
      JOIN finance.posting p ON p.transaction_id = t.id AND p.account_id = p_account_id
                            AND p.amount_minor = r.amount_minor AND p.currency::text = p_currency
     WHERE t.workspace_id = p_workspace_id AND t.status <> 'void' AND t.import_fingerprint IS NULL
       AND abs(t.booking_date - r.booking_date) <= 4
       AND NOT EXISTS (SELECT 1 FROM finance.staged_transaction s2 WHERE s2.batch_id = v_batch AND s2.match_transaction_id = t.id)
     ORDER BY abs(t.booking_date - r.booking_date), t.created_at LIMIT 1;
    IF FOUND THEN
      UPDATE finance.staged_transaction SET dup_kind = 'possible', match_transaction_id = v_cand, decision = 'link' WHERE id = r.id;
    END IF;
  END LOOP;

  -- new rows with a proposed category are ready to create; the others need a decision
  UPDATE finance.staged_transaction SET decision = 'create'
   WHERE batch_id = v_batch AND dup_kind IS NULL AND decision IS NULL AND coalesce(proposal->>'category_account_id', '') <> '';

  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.import_staged', 'import', v_batch,
                         jsonb_build_object('rows', jsonb_array_length(p_rows), 'file', left(p_filename, 255)));
  RETURN v_batch;
EXCEPTION WHEN invalid_text_representation OR not_null_violation OR check_violation OR datetime_field_overflow
          OR string_data_right_truncation OR numeric_value_out_of_range THEN
  RAISE EXCEPTION 'invalid_import_rows' USING ERRCODE = 'LF400';
END $$;

-- Summaries (live counts) ------------------------------------------------------------------------------------------
CREATE FUNCTION finance.batch_summary(p_ws uuid, p_batch uuid)
RETURNS TABLE (id uuid, account_id uuid, account_path text, file_id uuid, filename text, format text, currency text, status text,
               warnings jsonb, created_at timestamptz, committed_at timestamptz, rolled_back_at timestamptz, rollback_reason text,
               row_count bigint, exact_count bigint, possible_count bigint, create_count bigint, link_count bigint,
               skip_count bigint, undecided_count bigint, needs_category_count bigint, created_tx bigint)
LANGUAGE sql AS $$
  SELECT b.id, b.account_id, a.full_path, b.file_id, b.filename, b.format, b.currency::text, b.status, b.warnings, b.created_at,
         b.committed_at, b.rolled_back_at, b.rollback_reason,
         count(s.id),
         count(s.id) FILTER (WHERE s.dup_kind = 'exact'),
         count(s.id) FILTER (WHERE s.dup_kind = 'possible'),
         count(s.id) FILTER (WHERE s.decision = 'create'),
         count(s.id) FILTER (WHERE s.decision = 'link'),
         count(s.id) FILTER (WHERE s.decision = 'skip'),
         count(s.id) FILTER (WHERE s.decision IS NULL),
         count(s.id) FILTER (WHERE s.decision = 'create' AND coalesce(s.proposal->>'category_account_id', '') = ''),
         (SELECT count(*) FROM finance.transaction t WHERE t.import_batch_id = b.id AND t.status <> 'void')
  FROM finance.import_batch b
  JOIN finance.account a ON a.id = b.account_id
  LEFT JOIN finance.staged_transaction s ON s.batch_id = b.id
  WHERE b.workspace_id = p_ws AND (p_batch IS NULL OR b.id = p_batch) AND (p_batch IS NOT NULL OR b.status <> 'discarded')
  GROUP BY b.id, a.full_path
$$;

CREATE FUNCTION api.import_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, account_id uuid, account_path text, file_id uuid, filename text, format text, currency text, status text,
               warnings jsonb, created_at timestamptz, committed_at timestamptz, rolled_back_at timestamptz, rollback_reason text,
               row_count bigint, exact_count bigint, possible_count bigint, create_count bigint, link_count bigint,
               skip_count bigint, undecided_count bigint, needs_category_count bigint, created_tx bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM finance.batch_summary(p_workspace_id, NULL) ORDER BY 10 DESC LIMIT 100
$$;

CREATE FUNCTION api.import_get(p_workspace_id uuid, p_batch_id uuid)
RETURNS TABLE (id uuid, account_id uuid, account_path text, file_id uuid, filename text, format text, currency text, status text,
               warnings jsonb, created_at timestamptz, committed_at timestamptz, rolled_back_at timestamptz, rollback_reason text,
               row_count bigint, exact_count bigint, possible_count bigint, create_count bigint, link_count bigint,
               skip_count bigint, undecided_count bigint, needs_category_count bigint, created_tx bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM finance.batch_summary(p_workspace_id, p_batch_id)
$$;

CREATE FUNCTION api.import_rows(p_workspace_id uuid, p_batch_id uuid)
RETURNS TABLE (id uuid, row_no int, booking_date date, value_date date, description text, amount_minor bigint, currency text,
               merchant_key text, external_id text, dup_kind text, decision text, proposal jsonb, match_transaction_id uuid,
               match_description text, match_date date, transaction_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT s.id, s.row_no, s.booking_date, s.value_date, s.description, s.amount_minor, s.currency::text, s.merchant_key, s.external_id,
         s.dup_kind, s.decision, s.proposal, s.match_transaction_id, t.description, t.booking_date, s.transaction_id
  FROM finance.staged_transaction s
  LEFT JOIN finance.transaction t ON t.id = s.match_transaction_id
  WHERE s.batch_id = p_batch_id AND s.workspace_id = p_workspace_id
  ORDER BY s.row_no LIMIT 5000
$$;

-- Editing rows --------------------------------------------------------------------------------------------------------
-- p_patch keys: decision, category_account_id, payee_id, contact_id, tags, description. A key with null clears the value.
CREATE FUNCTION finance.patch_staged(p_ws uuid, p_batch uuid, p_row_ids uuid[], p_patch jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_status text; v_prop jsonb; v_n int; v_decision text; v_has_decision boolean;
BEGIN
  SELECT b.status INTO v_status FROM finance.import_batch b WHERE b.id = p_batch AND b.workspace_id = p_ws;
  IF v_status IS NULL THEN RAISE EXCEPTION 'import_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_status <> 'review' THEN RAISE EXCEPTION 'import_not_in_review' USING ERRCODE = 'LF409'; END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'patch_must_be_an_object' USING ERRCODE = 'LF400'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k
              WHERE k NOT IN ('decision', 'category_account_id', 'payee_id', 'contact_id', 'tags', 'description')) THEN
    RAISE EXCEPTION 'unknown_patch_field' USING ERRCODE = 'LF400';
  END IF;

  v_has_decision := p_patch ? 'decision';
  v_decision := nullif(p_patch->>'decision', '');
  IF v_has_decision AND v_decision IS NOT NULL AND v_decision NOT IN ('create', 'link', 'skip') THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE = 'LF400';
  END IF;
  IF v_decision = 'link' AND EXISTS (SELECT 1 FROM finance.staged_transaction s
                                      WHERE s.batch_id = p_batch AND s.id = ANY (p_row_ids) AND s.match_transaction_id IS NULL) THEN
    RAISE EXCEPTION 'nothing_to_link_to' USING ERRCODE = 'LF400';
  END IF;
  IF (p_patch->>'category_account_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM finance.account a WHERE a.id = (p_patch->>'category_account_id')::uuid AND a.workspace_id = p_ws
         AND NOT a.is_placeholder AND a.closed_on IS NULL) THEN
    RAISE EXCEPTION 'unknown_account' USING ERRCODE = 'LF400';
  END IF;
  IF (p_patch->>'payee_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM finance.payee p WHERE p.id = (p_patch->>'payee_id')::uuid AND p.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_payee' USING ERRCODE = 'LF400';
  END IF;
  IF (p_patch->>'contact_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM core.contact c WHERE c.id = (p_patch->>'contact_id')::uuid AND c.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_contact' USING ERRCODE = 'LF400';
  END IF;
  IF p_patch ? 'tags' AND jsonb_typeof(p_patch->'tags') NOT IN ('array', 'null') THEN
    RAISE EXCEPTION 'tags_must_be_a_list' USING ERRCODE = 'LF400';
  END IF;

  v_prop := p_patch - 'decision';
  UPDATE finance.staged_transaction s
     SET proposal = s.proposal || v_prop || jsonb_build_object('source', 'manual'),
         decision = CASE WHEN v_has_decision THEN v_decision
                         WHEN s.decision IS NULL AND coalesce(v_prop->>'category_account_id', '') <> '' AND s.dup_kind IS NULL THEN 'create'
                         ELSE s.decision END
   WHERE s.batch_id = p_batch AND s.workspace_id = p_ws AND s.id = ANY (p_row_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

CREATE PROCEDURE api.import_row_update(p_workspace_id uuid, p_batch_id uuid, p_row_id uuid, p_patch jsonb, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF finance.patch_staged(p_workspace_id, p_batch_id, ARRAY[p_row_id], p_patch) = 0 THEN
    RAISE EXCEPTION 'row_not_found' USING ERRCODE = 'LF404';
  END IF;
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'invalid_patch' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.import_rows_bulk(p_workspace_id uuid, p_batch_id uuid, p_row_ids uuid[], p_patch jsonb, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  PERFORM finance.patch_staged(p_workspace_id, p_batch_id, p_row_ids, p_patch);
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'invalid_patch' USING ERRCODE = 'LF400';
END $$;

-- p_proposals: [{row_id, proposal}] computed by the rules engine; rows the user edited by hand are left alone.
CREATE PROCEDURE api.import_reapply(p_workspace_id uuid, p_batch_id uuid, p_proposals jsonb, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_status text;
BEGIN
  SELECT b.status INTO v_status FROM finance.import_batch b WHERE b.id = p_batch_id AND b.workspace_id = p_workspace_id;
  IF v_status IS NULL THEN RAISE EXCEPTION 'import_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_status <> 'review' THEN RAISE EXCEPTION 'import_not_in_review' USING ERRCODE = 'LF409'; END IF;
  UPDATE finance.staged_transaction s
     SET proposal = e.elem->'proposal',
         decision = CASE WHEN s.decision IS NULL AND s.dup_kind IS NULL AND coalesce(e.elem->'proposal'->>'category_account_id', '') <> ''
                         THEN 'create' ELSE s.decision END
    FROM jsonb_array_elements(p_proposals) AS e(elem)
   WHERE s.id = (e.elem->>'row_id')::uuid AND s.batch_id = p_batch_id AND s.workspace_id = p_workspace_id
     AND coalesce(s.proposal->>'source', '') <> 'manual';
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'invalid_proposals' USING ERRCODE = 'LF400';
END $$;

-- Commit ------------------------------------------------------------------------------------------------------------
CREATE FUNCTION finance.revise(p_tx uuid, p_user uuid, p_reason text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO finance.transaction_revision (transaction_id, version, snapshot, changed_by, reason)
  SELECT t.id, t.version, finance.snapshot(t.id), p_user, p_reason FROM finance.transaction t WHERE t.id = p_tx
$$;

-- Creates the transactions, links the matched manual entries and marks the batch committed, all or nothing.
CREATE FUNCTION api.import_commit(p_workspace_id uuid, p_user_id uuid, p_batch_id uuid, p_ctx jsonb)
RETURNS TABLE (created int, linked int, skipped int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_b finance.import_batch%ROWTYPE; r finance.staged_transaction%ROWTYPE; v_tx uuid; v_contact uuid; v_status text;
  v_created int := 0; v_linked int := 0; v_skipped int := 0; v_n int; v_postings jsonb; v_desc text;
BEGIN
  SELECT * INTO v_b FROM finance.import_batch b WHERE b.id = p_batch_id AND b.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_b.status <> 'review' THEN RAISE EXCEPTION 'import_not_in_review' USING ERRCODE = 'LF409'; END IF;

  SELECT count(*) INTO v_n FROM finance.staged_transaction s WHERE s.batch_id = p_batch_id AND s.decision IS NULL;
  IF v_n > 0 THEN RAISE EXCEPTION 'rows_undecided: % rows still need a decision', v_n USING ERRCODE = 'LF400'; END IF;
  SELECT count(*) INTO v_n FROM finance.staged_transaction s
   WHERE s.batch_id = p_batch_id AND s.decision = 'create' AND coalesce(s.proposal->>'category_account_id', '') = '';
  IF v_n > 0 THEN RAISE EXCEPTION 'rows_need_category: % rows to create have no category', v_n USING ERRCODE = 'LF400'; END IF;

  FOR r IN SELECT * FROM finance.staged_transaction s WHERE s.batch_id = p_batch_id ORDER BY s.row_no LOOP
    BEGIN
      IF r.decision = 'skip' THEN
        v_skipped := v_skipped + 1;

      ELSIF r.decision = 'create' THEN
        v_contact := finance.resolve_contact(p_workspace_id, nullif(r.proposal->>'payee_id', '')::uuid, nullif(r.proposal->>'contact_id', '')::uuid);
        v_desc := left(coalesce(nullif(btrim(r.proposal->>'description'), ''), nullif(initcap(lower(r.merchant_key)), ''), r.description), 500);
        INSERT INTO finance.transaction (workspace_id, booking_date, description, payee_id, contact_id, status, source, notes,
                                         created_by, import_batch_id, import_fingerprint, merchant_key)
        VALUES (p_workspace_id, r.booking_date, v_desc, nullif(r.proposal->>'payee_id', '')::uuid, v_contact, 'reconciled', 'import',
                left(r.description, 2000), p_user_id, p_batch_id, r.fingerprint, nullif(r.merchant_key, ''))
        RETURNING id INTO v_tx;
        v_postings := jsonb_build_array(
          jsonb_build_object('account_id', v_b.account_id, 'amount_minor', r.amount_minor, 'currency', r.currency::text),
          jsonb_build_object('account_id', (r.proposal->>'category_account_id')::uuid, 'amount_minor', -r.amount_minor, 'currency', r.currency::text));
        PERFORM finance.apply_postings(p_workspace_id, v_tx, r.booking_date, v_postings);
        PERFORM finance.apply_tags(p_workspace_id, v_tx,
          ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.proposal->'tags') = 'array' THEN r.proposal->'tags' ELSE '[]'::jsonb END)));
        UPDATE finance.staged_transaction SET transaction_id = v_tx WHERE id = r.id;
        v_created := v_created + 1;

      ELSIF r.decision = 'link' THEN
        SELECT t.status INTO v_status FROM finance.transaction t
         WHERE t.id = r.match_transaction_id AND t.workspace_id = p_workspace_id FOR UPDATE;
        IF v_status IS NULL OR v_status = 'void' THEN RAISE EXCEPTION 'the entry to link to no longer exists' USING ERRCODE = 'LF409'; END IF;
        PERFORM finance.revise(r.match_transaction_id, p_user_id, 'import link');
        UPDATE finance.transaction SET status = 'reconciled', import_fingerprint = r.fingerprint,
               merchant_key = coalesce(merchant_key, nullif(r.merchant_key, '')), version = version + 1, updated_at = now()
         WHERE id = r.match_transaction_id;
        UPDATE finance.staged_transaction SET prev_status = v_status, transaction_id = r.match_transaction_id WHERE id = r.id;
        v_linked := v_linked + 1;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN RAISE EXCEPTION 'row %: this statement row is already in the ledger', r.row_no USING ERRCODE = 'LF409';
      WHEN OTHERS THEN RAISE EXCEPTION 'row %: %', r.row_no, SQLERRM USING ERRCODE = SQLSTATE;
    END;
  END LOOP;

  UPDATE finance.import_batch SET status = 'committed', committed_at = now() WHERE id = p_batch_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.import_committed', 'import', p_batch_id,
                         jsonb_build_object('created', v_created, 'linked', v_linked, 'skipped', v_skipped));
  RETURN QUERY SELECT v_created, v_linked, v_skipped;
END $$;

-- Undo a committed import: created transactions are voided, linked entries go back to how they were.
CREATE PROCEDURE api.import_rollback(p_workspace_id uuid, p_user_id uuid, p_batch_id uuid, p_reason text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_b finance.import_batch%ROWTYPE; r finance.staged_transaction%ROWTYPE; v_tx finance.transaction%ROWTYPE;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = 'LF400'; END IF;
  SELECT * INTO v_b FROM finance.import_batch b WHERE b.id = p_batch_id AND b.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'import_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_b.status <> 'committed' THEN RAISE EXCEPTION 'import_not_committed' USING ERRCODE = 'LF409'; END IF;

  FOR r IN SELECT * FROM finance.staged_transaction s WHERE s.batch_id = p_batch_id AND s.transaction_id IS NOT NULL ORDER BY s.row_no LOOP
    SELECT * INTO v_tx FROM finance.transaction t WHERE t.id = r.transaction_id FOR UPDATE;
    IF r.decision = 'create' AND v_tx.status <> 'void' THEN
      PERFORM finance.revise(v_tx.id, p_user_id, 'import rollback');
      UPDATE finance.transaction SET status = 'void', voided_at = now(), void_reason = 'Import rolled back: ' || btrim(p_reason),
             version = version + 1, updated_at = now() WHERE id = v_tx.id;
    ELSIF r.decision = 'link' AND v_tx.status <> 'void' AND v_tx.import_fingerprint = r.fingerprint THEN
      PERFORM finance.revise(v_tx.id, p_user_id, 'import rollback');
      UPDATE finance.transaction SET status = coalesce(r.prev_status, 'cleared'), import_fingerprint = NULL, merchant_key = NULL,
             version = version + 1, updated_at = now() WHERE id = v_tx.id;
    END IF;
  END LOOP;

  UPDATE finance.import_batch SET status = 'rolled_back', rolled_back_at = now(), rollback_reason = btrim(p_reason) WHERE id = p_batch_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.import_rolled_back', 'import', p_batch_id, jsonb_build_object('reason', btrim(p_reason)));
END $$;

CREATE PROCEDURE api.import_discard(p_workspace_id uuid, p_batch_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_status text;
BEGIN
  SELECT b.status INTO v_status FROM finance.import_batch b WHERE b.id = p_batch_id AND b.workspace_id = p_workspace_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'import_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_status <> 'review' THEN RAISE EXCEPTION 'import_not_in_review' USING ERRCODE = 'LF409'; END IF;
  DELETE FROM finance.staged_transaction WHERE batch_id = p_batch_id;
  UPDATE finance.import_batch SET status = 'discarded' WHERE id = p_batch_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.import_discarded', 'import', p_batch_id, '{}'::jsonb);
END $$;

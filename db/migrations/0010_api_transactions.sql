-- Transactions: create, edit (optimistic concurrency + revision snapshot), void, get, list.

CREATE FUNCTION finance.resolve_contact(p_ws uuid, p_payee_id uuid, p_contact_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_contact uuid := p_contact_id;
BEGIN
  IF p_payee_id IS NOT NULL THEN
    PERFORM 1 FROM finance.payee pe WHERE pe.id = p_payee_id AND pe.workspace_id = p_ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown_payee' USING ERRCODE = 'LF400'; END IF;
    -- A payee linked to a contact fills the contact in when none was chosen.
    IF v_contact IS NULL THEN SELECT pe.contact_id INTO v_contact FROM finance.payee pe WHERE pe.id = p_payee_id; END IF;
  END IF;
  IF v_contact IS NOT NULL THEN
    PERFORM 1 FROM core.contact c WHERE c.id = v_contact AND c.workspace_id = p_ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown_contact' USING ERRCODE = 'LF400'; END IF;
  END IF;
  RETURN v_contact;
END $$;

-- Replaces the postings of a transaction and enforces every ledger rule except "balanced at commit" (trigger).
CREATE FUNCTION finance.apply_postings(p_ws uuid, p_tx uuid, p_date date, p_postings jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_n int;
BEGIN
  IF p_postings IS NULL OR jsonb_typeof(p_postings) <> 'array' THEN RAISE EXCEPTION 'postings_required' USING ERRCODE = 'LF400'; END IF;
  v_n := jsonb_array_length(p_postings);
  IF v_n < 2 OR v_n > 50 THEN RAISE EXCEPTION 'two_to_fifty_postings_required' USING ERRCODE = 'LF400'; END IF;

  DELETE FROM finance.posting WHERE transaction_id = p_tx;
  INSERT INTO finance.posting (workspace_id, transaction_id, account_id, amount_minor, currency, memo, position)
  SELECT p_ws, p_tx, (e.elem->>'account_id')::uuid, (e.elem->>'amount_minor')::bigint,
         upper(btrim(e.elem->>'currency')), nullif(left(btrim(e.elem->>'memo'), 500), ''), (e.ord - 1)::int
  FROM jsonb_array_elements(p_postings) WITH ORDINALITY AS e(elem, ord);

  IF EXISTS (SELECT 1 FROM finance.posting p WHERE p.transaction_id = p_tx AND p.currency::text !~ '^[A-Z]{3}$') THEN
    RAISE EXCEPTION 'invalid_currency' USING ERRCODE = 'LF400';
  END IF;
  IF EXISTS (SELECT 1 FROM finance.posting p LEFT JOIN finance.account a ON a.id = p.account_id AND a.workspace_id = p_ws
             WHERE p.transaction_id = p_tx AND a.id IS NULL) THEN
    RAISE EXCEPTION 'unknown_account' USING ERRCODE = 'LF400';
  END IF;
  IF EXISTS (SELECT 1 FROM finance.posting p JOIN finance.account a ON a.id = p.account_id
             WHERE p.transaction_id = p_tx AND a.is_placeholder) THEN
    RAISE EXCEPTION 'placeholder_account_cannot_hold_postings' USING ERRCODE = 'LF400';
  END IF;
  IF EXISTS (SELECT 1 FROM finance.posting p JOIN finance.account a ON a.id = p.account_id
             WHERE p.transaction_id = p_tx AND a.closed_on IS NOT NULL AND a.closed_on < p_date) THEN
    RAISE EXCEPTION 'account_closed' USING ERRCODE = 'LF400';
  END IF;
  IF EXISTS (SELECT 1 FROM finance.posting p JOIN finance.account a ON a.id = p.account_id
             WHERE p.transaction_id = p_tx AND a.currency IS NOT NULL AND a.currency <> p.currency) THEN
    RAISE EXCEPTION 'currency_mismatch' USING ERRCODE = 'LF400';
  END IF;
  IF EXISTS (SELECT 1 FROM finance.posting p WHERE p.transaction_id = p_tx GROUP BY p.currency HAVING sum(p.amount_minor) <> 0) THEN
    RAISE EXCEPTION 'unbalanced' USING ERRCODE = 'LF400';
  END IF;
END $$;

CREATE FUNCTION finance.apply_tags(p_ws uuid, p_tx uuid, p_tags text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_name text; v_names text[];
BEGIN
  DELETE FROM finance.transaction_tag WHERE transaction_id = p_tx;
  IF p_tags IS NULL THEN RETURN; END IF;
  SELECT coalesce(array_agg(DISTINCT s.n), ARRAY[]::text[]) INTO v_names
  FROM (SELECT lower(regexp_replace(btrim(x.tag_raw), '^#', '')) AS n FROM unnest(p_tags) AS x(tag_raw)) s WHERE s.n <> '';
  IF cardinality(v_names) > 20 THEN RAISE EXCEPTION 'too_many_tags' USING ERRCODE = 'LF400'; END IF;
  FOREACH v_name IN ARRAY v_names LOOP
    IF v_name !~ '^[a-z0-9][a-z0-9:_.-]{0,49}$' THEN RAISE EXCEPTION 'invalid_tag' USING ERRCODE = 'LF400'; END IF;
    INSERT INTO finance.tag (workspace_id, name) VALUES (p_ws, v_name) ON CONFLICT (workspace_id, name) DO NOTHING;
    INSERT INTO finance.transaction_tag (transaction_id, tag_id)
    SELECT p_tx, g.id FROM finance.tag g WHERE g.workspace_id = p_ws AND g.name = v_name;
  END LOOP;
END $$;

CREATE FUNCTION finance.snapshot(p_tx uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'booking_date', t.booking_date, 'description', t.description, 'payee_id', t.payee_id,
    'contact_id', t.contact_id, 'status', t.status, 'notes', t.notes, 'version', t.version,
    'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('account_id', p.account_id, 'amount_minor', p.amount_minor,
                                                               'currency', p.currency, 'memo', p.memo) ORDER BY p.position)
                          FROM finance.posting p WHERE p.transaction_id = t.id), '[]'::jsonb),
    'tags', coalesce((SELECT jsonb_agg(g.name ORDER BY g.name)
                      FROM finance.transaction_tag tt JOIN finance.tag g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id), '[]'::jsonb))
  FROM finance.transaction t WHERE t.id = p_tx
$$;

CREATE FUNCTION api.transaction_create(p_workspace_id uuid, p_user_id uuid, p_booking_date date, p_description text,
                                       p_payee_id uuid, p_contact_id uuid, p_status text, p_notes text,
                                       p_postings jsonb, p_tags text[], p_idempotency_key text, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_id uuid; v_contact uuid; v_desc text := btrim(coalesce(p_description, '')); v_status text := coalesce(p_status, 'cleared');
BEGIN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT t.id INTO v_id FROM finance.transaction t WHERE t.workspace_id = p_workspace_id AND t.idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_id; END IF;
  END IF;
  IF p_booking_date IS NULL THEN RAISE EXCEPTION 'booking_date_required' USING ERRCODE = 'LF400'; END IF;
  IF v_desc = '' OR length(v_desc) > 500 THEN RAISE EXCEPTION 'invalid_description' USING ERRCODE = 'LF400'; END IF;
  IF v_status NOT IN ('pending', 'cleared') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = 'LF400'; END IF;
  v_contact := finance.resolve_contact(p_workspace_id, p_payee_id, p_contact_id);

  INSERT INTO finance.transaction (workspace_id, booking_date, description, payee_id, contact_id, status, notes, created_by, idempotency_key)
  VALUES (p_workspace_id, p_booking_date, v_desc, p_payee_id, v_contact, v_status, nullif(btrim(p_notes), ''), p_user_id, p_idempotency_key)
  RETURNING id INTO v_id;
  PERFORM finance.apply_postings(p_workspace_id, v_id, p_booking_date, p_postings);
  PERFORM finance.apply_tags(p_workspace_id, v_id, p_tags);
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.transaction_created', 'transaction', v_id,
                         jsonb_build_object('booking_date', p_booking_date, 'description', v_desc));
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN
    SELECT t.id INTO v_id FROM finance.transaction t WHERE t.workspace_id = p_workspace_id AND t.idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_id; END IF;
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'LF409';
  WHEN invalid_text_representation OR numeric_value_out_of_range OR not_null_violation OR check_violation
       OR foreign_key_violation OR string_data_right_truncation OR invalid_parameter_value OR datetime_field_overflow THEN
    RAISE EXCEPTION 'invalid_transaction' USING ERRCODE = 'LF400';
END $$;

-- Returns the new version. p_expected_version guards against lost updates.
CREATE FUNCTION api.transaction_update(p_workspace_id uuid, p_user_id uuid, p_transaction_id uuid, p_expected_version int,
                                       p_booking_date date, p_description text, p_payee_id uuid, p_contact_id uuid,
                                       p_status text, p_notes text, p_postings jsonb, p_tags text[], p_ctx jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_tx finance.transaction%ROWTYPE; v_contact uuid; v_desc text := btrim(coalesce(p_description, ''));
  v_status text := coalesce(p_status, 'cleared');
BEGIN
  SELECT * INTO v_tx FROM finance.transaction t WHERE t.id = p_transaction_id AND t.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_tx.status = 'void' THEN RAISE EXCEPTION 'transaction_is_void' USING ERRCODE = 'LF409'; END IF;
  IF v_tx.version <> p_expected_version THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'LF409'; END IF;
  IF p_booking_date IS NULL THEN RAISE EXCEPTION 'booking_date_required' USING ERRCODE = 'LF400'; END IF;
  IF v_desc = '' OR length(v_desc) > 500 THEN RAISE EXCEPTION 'invalid_description' USING ERRCODE = 'LF400'; END IF;
  IF v_status NOT IN ('pending', 'cleared', 'reconciled') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = 'LF400'; END IF;
  v_contact := finance.resolve_contact(p_workspace_id, p_payee_id, p_contact_id);

  INSERT INTO finance.transaction_revision (transaction_id, version, snapshot, changed_by, reason)
  VALUES (v_tx.id, v_tx.version, finance.snapshot(v_tx.id), p_user_id, 'edit');

  UPDATE finance.transaction
     SET booking_date = p_booking_date, description = v_desc, payee_id = p_payee_id, contact_id = v_contact,
         status = v_status, notes = nullif(btrim(p_notes), ''), version = version + 1, updated_at = now()
   WHERE id = v_tx.id;
  PERFORM finance.apply_postings(p_workspace_id, v_tx.id, p_booking_date, p_postings);
  PERFORM finance.apply_tags(p_workspace_id, v_tx.id, p_tags);
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.transaction_updated', 'transaction', v_tx.id,
                         jsonb_build_object('from_version', v_tx.version));
  RETURN v_tx.version + 1;
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range OR not_null_violation OR check_violation
       OR foreign_key_violation OR string_data_right_truncation OR invalid_parameter_value OR datetime_field_overflow THEN
    RAISE EXCEPTION 'invalid_transaction' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.transaction_void(p_workspace_id uuid, p_user_id uuid, p_transaction_id uuid, p_reason text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_tx finance.transaction%ROWTYPE;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = 'LF400'; END IF;
  SELECT * INTO v_tx FROM finance.transaction t WHERE t.id = p_transaction_id AND t.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_tx.status = 'void' THEN RAISE EXCEPTION 'transaction_is_void' USING ERRCODE = 'LF409'; END IF;
  INSERT INTO finance.transaction_revision (transaction_id, version, snapshot, changed_by, reason)
  VALUES (v_tx.id, v_tx.version, finance.snapshot(v_tx.id), p_user_id, 'void');
  UPDATE finance.transaction
     SET status = 'void', voided_at = now(), void_reason = btrim(p_reason), version = version + 1, updated_at = now()
   WHERE id = v_tx.id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.transaction_voided', 'transaction', v_tx.id,
                         jsonb_build_object('reason', btrim(p_reason)));
END $$;

CREATE FUNCTION api.transaction_get(p_workspace_id uuid, p_transaction_id uuid)
RETURNS TABLE (id uuid, booking_date date, description text, payee_id uuid, payee_name text, contact_id uuid,
               contact_name text, status text, notes text, version int, source text, created_at timestamptz,
               updated_at timestamptz, voided_at timestamptz, void_reason text, postings jsonb, tags text[])
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.id, t.booking_date, t.description, t.payee_id, pe.name, t.contact_id, c.name, t.status, t.notes, t.version,
         t.source, t.created_at, t.updated_at, t.voided_at, t.void_reason,
         coalesce((SELECT jsonb_agg(jsonb_build_object('account_id', p.account_id, 'account_path', a.full_path,
                                                       'amount_minor', p.amount_minor, 'currency', p.currency::text, 'memo', p.memo)
                                    ORDER BY p.position)
                   FROM finance.posting p JOIN finance.account a ON a.id = p.account_id WHERE p.transaction_id = t.id), '[]'::jsonb),
         coalesce((SELECT array_agg(g.name ORDER BY g.name)
                   FROM finance.transaction_tag tt JOIN finance.tag g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id), ARRAY[]::text[])
  FROM finance.transaction t
  LEFT JOIN finance.payee pe ON pe.id = t.payee_id
  LEFT JOIN core.contact c ON c.id = t.contact_id
  WHERE t.workspace_id = p_workspace_id AND t.id = p_transaction_id
$$;

-- Newest first, keyset paging on (booking_date, id). The account filter includes sub-accounts.
CREATE FUNCTION api.transaction_list(p_workspace_id uuid, p_from date, p_to date, p_account_id uuid, p_payee_id uuid,
                                     p_contact_id uuid, p_tag text, p_q text, p_include_void boolean, p_limit int,
                                     p_before_date date, p_before_id uuid)
RETURNS TABLE (id uuid, booking_date date, description text, payee_id uuid, payee_name text, contact_id uuid,
               contact_name text, status text, notes text, version int, source text, created_at timestamptz,
               updated_at timestamptz, voided_at timestamptz, void_reason text, postings jsonb, tags text[])
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.id, t.booking_date, t.description, t.payee_id, pe.name, t.contact_id, c.name, t.status, t.notes, t.version,
         t.source, t.created_at, t.updated_at, t.voided_at, t.void_reason,
         coalesce((SELECT jsonb_agg(jsonb_build_object('account_id', p.account_id, 'account_path', a.full_path,
                                                       'amount_minor', p.amount_minor, 'currency', p.currency::text, 'memo', p.memo)
                                    ORDER BY p.position)
                   FROM finance.posting p JOIN finance.account a ON a.id = p.account_id WHERE p.transaction_id = t.id), '[]'::jsonb),
         coalesce((SELECT array_agg(g.name ORDER BY g.name)
                   FROM finance.transaction_tag tt JOIN finance.tag g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id), ARRAY[]::text[])
  FROM finance.transaction t
  LEFT JOIN finance.payee pe ON pe.id = t.payee_id
  LEFT JOIN core.contact c ON c.id = t.contact_id
  WHERE t.workspace_id = p_workspace_id
    AND (p_include_void OR t.status <> 'void')
    AND (p_from IS NULL OR t.booking_date >= p_from)
    AND (p_to IS NULL OR t.booking_date <= p_to)
    AND (p_payee_id IS NULL OR t.payee_id = p_payee_id)
    AND (p_contact_id IS NULL OR t.contact_id = p_contact_id)
    AND (p_tag IS NULL OR EXISTS (SELECT 1 FROM finance.transaction_tag tt JOIN finance.tag g ON g.id = tt.tag_id
                                  WHERE tt.transaction_id = t.id AND g.name = lower(p_tag)))
    AND (p_account_id IS NULL OR EXISTS (
          SELECT 1 FROM finance.posting p
          JOIN finance.account a2 ON a2.id = p.account_id
          JOIN finance.account f ON f.id = p_account_id AND f.workspace_id = p_workspace_id
          WHERE p.transaction_id = t.id AND (a2.id = f.id OR left(a2.full_path, length(f.full_path) + 1) = f.full_path || ':')))
    AND (p_q IS NULL OR position(lower(p_q) IN lower(t.description)) > 0
                     OR position(lower(p_q) IN lower(coalesce(pe.name, ''))) > 0
                     OR position(lower(p_q) IN lower(coalesce(c.name, ''))) > 0
                     OR position(lower(p_q) IN lower(coalesce(t.notes, ''))) > 0)
    AND (p_before_date IS NULL OR (t.booking_date, t.id) < (p_before_date, p_before_id))
  ORDER BY t.booking_date DESC, t.id DESC
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- Fixes found in review. Every routine below keeps its signature (CREATE OR REPLACE), so grants are unchanged.
--  * transaction_update: an omitted status keeps the current status; NULL tags keep the existing tags.
--  * transaction_list: paging with only one half of the (date, id) cursor no longer returns nothing.
--  * user_register: registrations are serialised, so a fresh install cannot end up with two owners.
--  * member_remove: also drops the member's resource grants and revokes their tokens for that workspace.
--  * login_attempt (new): counts a password attempt and checks the lockout in one atomic step.

CREATE OR REPLACE FUNCTION finance.apply_tags(p_ws uuid, p_tx uuid, p_tags text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_name text; v_names text[];
BEGIN
  -- NULL means "leave the tags alone"; an empty array clears them.
  IF p_tags IS NULL THEN RETURN; END IF;
  DELETE FROM finance.transaction_tag WHERE transaction_id = p_tx;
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

CREATE OR REPLACE FUNCTION api.transaction_update(p_workspace_id uuid, p_user_id uuid, p_transaction_id uuid, p_expected_version int,
                                       p_booking_date date, p_description text, p_payee_id uuid, p_contact_id uuid,
                                       p_status text, p_notes text, p_postings jsonb, p_tags text[], p_ctx jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_tx finance.transaction%ROWTYPE; v_contact uuid; v_desc text := btrim(coalesce(p_description, ''));
  v_status text;
BEGIN
  SELECT * INTO v_tx FROM finance.transaction t WHERE t.id = p_transaction_id AND t.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_tx.status = 'void' THEN RAISE EXCEPTION 'transaction_is_void' USING ERRCODE = 'LF409'; END IF;
  -- An omitted status keeps the current one (an edit must not turn a reconciled entry back into cleared).
  v_status := coalesce(p_status, v_tx.status);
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

CREATE OR REPLACE FUNCTION api.transaction_list(p_workspace_id uuid, p_from date, p_to date, p_account_id uuid, p_payee_id uuid,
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
    AND (p_before_date IS NULL
         OR (p_before_id IS NULL AND t.booking_date < p_before_date)
         OR (p_before_id IS NOT NULL AND (t.booking_date, t.id) < (p_before_date, p_before_id)))
  ORDER BY t.booking_date DESC, t.id DESC
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

CREATE OR REPLACE FUNCTION api.user_register(p_email text, p_display_name text, p_password_hash text, p_allow_more boolean)
RETURNS TABLE (user_id uuid, workspace_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_email text := lower(btrim(p_email));
  v_user  uuid;
  v_ws    uuid;
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = 'LF400';
  END IF;
  IF length(btrim(p_display_name)) = 0 THEN
    RAISE EXCEPTION 'invalid_display_name' USING ERRCODE = 'LF400';
  END IF;
  -- Serialise registrations so two first-run requests cannot both pass the "no users yet" check.
  PERFORM pg_advisory_xact_lock(727002);
  IF NOT p_allow_more AND EXISTS (SELECT 1 FROM core.app_user) THEN
    RAISE EXCEPTION 'registration_closed' USING ERRCODE = 'LF403';
  END IF;

  INSERT INTO core.app_user (email, display_name) VALUES (v_email, btrim(p_display_name)) RETURNING id INTO v_user;
  INSERT INTO core.credential (user_id, kind, secret) VALUES (v_user, 'password', convert_to(p_password_hash, 'UTF8'));
  INSERT INTO core.workspace (name) VALUES (btrim(p_display_name) || '''s workspace') RETURNING id INTO v_ws;
  INSERT INTO core.membership (workspace_id, user_id, role) VALUES (v_ws, v_user, 'owner');
  RETURN QUERY SELECT v_user, v_ws;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'email_taken' USING ERRCODE = 'LF409';
END $$;

CREATE OR REPLACE PROCEDURE api.member_remove(p_workspace_id uuid, p_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_current text;
BEGIN
  SELECT m.role INTO v_current FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.user_id = p_user_id FOR UPDATE;
  IF v_current IS NULL THEN RAISE EXCEPTION 'member_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_current = 'owner'
     AND (SELECT count(*) FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.role = 'owner') = 1 THEN
    RAISE EXCEPTION 'last_owner' USING ERRCODE = 'LF409';
  END IF;
  DELETE FROM core.membership WHERE workspace_id = p_workspace_id AND user_id = p_user_id;
  UPDATE core.session SET workspace_id = NULL WHERE user_id = p_user_id AND workspace_id = p_workspace_id;
  -- Access must end completely: per-resource grants and tokens issued for this workspace go with the membership.
  DELETE FROM core.resource_grant WHERE user_id = p_user_id AND workspace_id = p_workspace_id;
  UPDATE core.api_token SET revoked_at = now() WHERE user_id = p_user_id AND workspace_id = p_workspace_id AND revoked_at IS NULL;
END $$;

-- Lockout without a race: the attempt is counted BEFORE the (slow) password check, under a row lock, so a burst of
-- parallel guesses cannot all slip in ahead of the first recorded failure. Returns the lock expiry when locked.
-- A correct password is then undone by api.login_succeeded (or, with a second factor, after the code is verified).
CREATE FUNCTION api.login_attempt(p_user_id uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_locked timestamptz;
BEGIN
  SELECT u.locked_until INTO v_locked FROM core.app_user u WHERE u.id = p_user_id FOR UPDATE;
  IF v_locked IS NOT NULL AND v_locked > now() THEN RETURN v_locked; END IF;
  UPDATE core.app_user
     SET failed_logins = failed_logins + 1,
         locked_until  = CASE WHEN failed_logins + 1 >= 5
                              THEN now() + make_interval(secs => least(3600, 30 * power(2, failed_logins + 1 - 5)))
                              ELSE locked_until END
   WHERE id = p_user_id;
  RETURN NULL;
END $$;

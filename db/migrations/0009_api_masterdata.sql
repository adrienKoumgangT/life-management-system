-- Contacts, accounts, payees, tags, default chart of accounts.
-- Write routines take p_ctx = {actor_user_id, actor_token_id, ip, request_id} and audit inside the same transaction.

-- Contacts ----------------------------------------------------------------------------------------------------
CREATE FUNCTION api.contact_create(p_workspace_id uuid, p_name text, p_kind text, p_email text, p_phone text,
                                   p_notes text, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) = 0 OR length(p_name) > 200 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF p_kind NOT IN ('person', 'organization') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'LF400'; END IF;
  INSERT INTO core.contact (workspace_id, kind, name, email, phone, notes)
  VALUES (p_workspace_id, p_kind, btrim(p_name), nullif(btrim(p_email), ''), nullif(btrim(p_phone), ''), nullif(btrim(p_notes), ''))
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'contact.created', 'contact', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'contact_exists' USING ERRCODE = 'LF409';
END $$;

CREATE PROCEDURE api.contact_update(p_workspace_id uuid, p_contact_id uuid, p_name text, p_kind text, p_email text,
                                    p_phone text, p_notes text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF length(btrim(coalesce(p_name, ''))) = 0 OR length(p_name) > 200 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF p_kind NOT IN ('person', 'organization') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'LF400'; END IF;
  UPDATE core.contact SET name = btrim(p_name), kind = p_kind, email = nullif(btrim(p_email), ''),
         phone = nullif(btrim(p_phone), ''), notes = nullif(btrim(p_notes), ''), updated_at = now()
   WHERE id = p_contact_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'contact.updated', 'contact', p_contact_id, '{}'::jsonb);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'contact_exists' USING ERRCODE = 'LF409';
END $$;

CREATE PROCEDURE api.contact_set_archived(p_workspace_id uuid, p_contact_id uuid, p_archived boolean, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.contact SET archived_at = CASE WHEN p_archived THEN now() END, updated_at = now()
   WHERE id = p_contact_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, CASE WHEN p_archived THEN 'contact.archived' ELSE 'contact.restored' END,
                         'contact', p_contact_id, '{}'::jsonb);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'contact_exists' USING ERRCODE = 'LF409';
END $$;

CREATE FUNCTION api.contact_list(p_workspace_id uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, kind text, name text, email text, phone text, notes text, archived_at timestamptz, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT c.id, c.kind, c.name, c.email, c.phone, c.notes, c.archived_at,
         (SELECT count(*) FROM finance.transaction t WHERE t.contact_id = c.id AND t.status <> 'void')
  FROM core.contact c
  WHERE c.workspace_id = p_workspace_id AND (p_include_archived OR c.archived_at IS NULL)
  ORDER BY lower(c.name)
$$;

-- Accounts ----------------------------------------------------------------------------------------------------
CREATE FUNCTION api.account_create(p_workspace_id uuid, p_parent_id uuid, p_name text, p_kind text, p_currency text,
                                   p_institution text, p_is_placeholder boolean, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_id uuid; v_parent finance.account%ROWTYPE; v_kind text := p_kind; v_path text; v_name text := btrim(coalesce(p_name, ''));
BEGIN
  IF v_name = '' OR v_name ~ ':' OR length(v_name) > 100 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF p_currency IS NOT NULL AND p_currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'invalid_currency' USING ERRCODE = 'LF400'; END IF;
  IF p_parent_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM finance.account a WHERE a.id = p_parent_id AND a.workspace_id = p_workspace_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'parent_not_found' USING ERRCODE = 'LF404'; END IF;
    v_kind := v_parent.kind;
    v_path := v_parent.full_path || ':' || v_name;
  ELSE
    IF v_kind IS NULL OR v_kind NOT IN ('asset', 'liability', 'income', 'expense', 'equity') THEN
      RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'LF400';
    END IF;
    v_path := v_name;
  END IF;
  INSERT INTO finance.account (workspace_id, parent_id, name, full_path, kind, currency, institution, is_placeholder)
  VALUES (p_workspace_id, p_parent_id, v_name, v_path, v_kind, p_currency, nullif(btrim(p_institution), ''), coalesce(p_is_placeholder, false))
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.account_created', 'account', v_id, jsonb_build_object('path', v_path));
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'account_exists' USING ERRCODE = 'LF409';
END $$;

-- Rename (re-paths all descendants), set institution, close or reopen (p_closed_on NULL = open).
CREATE PROCEDURE api.account_update(p_workspace_id uuid, p_account_id uuid, p_name text, p_institution text,
                                    p_closed_on date, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_acc finance.account%ROWTYPE; v_name text := btrim(coalesce(p_name, '')); v_old text; v_new text;
BEGIN
  SELECT * INTO v_acc FROM finance.account a WHERE a.id = p_account_id AND a.workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'account_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_name = '' OR v_name ~ ':' OR length(v_name) > 100 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;

  IF v_name <> v_acc.name THEN
    v_old := v_acc.full_path;
    v_new := CASE WHEN v_acc.parent_id IS NULL THEN v_name
                  ELSE (SELECT a.full_path FROM finance.account a WHERE a.id = v_acc.parent_id) || ':' || v_name END;
    UPDATE finance.account SET full_path = v_new || substr(full_path, length(v_old) + 1)
     WHERE workspace_id = p_workspace_id AND (id = p_account_id OR left(full_path, length(v_old) + 1) = v_old || ':');
    UPDATE finance.account SET name = v_name WHERE id = p_account_id;
  END IF;

  IF p_closed_on IS NOT NULL AND v_acc.closed_on IS DISTINCT FROM p_closed_on AND EXISTS (
       SELECT 1 FROM finance.posting p JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void'
       WHERE p.account_id = p_account_id GROUP BY p.currency HAVING sum(p.amount_minor) <> 0) THEN
    RAISE EXCEPTION 'balance_not_zero' USING ERRCODE = 'LF409';
  END IF;
  UPDATE finance.account SET institution = nullif(btrim(p_institution), ''), closed_on = p_closed_on WHERE id = p_account_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.account_updated', 'account', p_account_id, '{}'::jsonb);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'account_exists' USING ERRCODE = 'LF409';
END $$;

CREATE FUNCTION api.account_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, parent_id uuid, name text, full_path text, kind text, currency text, institution text,
               is_placeholder boolean, opened_on date, closed_on date)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT a.id, a.parent_id, a.name, a.full_path, a.kind, a.currency::text, a.institution, a.is_placeholder, a.opened_on, a.closed_on
  FROM finance.account a WHERE a.workspace_id = p_workspace_id ORDER BY a.full_path
$$;

-- Balances are derived from postings. own = this account only, total = this account plus descendants.
-- Raw signed values (debit +, credit -); the UI flips the sign for liability, income and equity.
CREATE FUNCTION api.account_balances(p_workspace_id uuid, p_as_of date)
RETURNS TABLE (account_id uuid, currency text, own_minor bigint, total_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH own AS (
    SELECT p.account_id AS aid, p.currency::text AS cur, sum(p.amount_minor) AS s
    FROM finance.posting p JOIN finance.transaction t ON t.id = p.transaction_id
    WHERE t.workspace_id = p_workspace_id AND t.status <> 'void' AND (p_as_of IS NULL OR t.booking_date <= p_as_of)
    GROUP BY p.account_id, p.currency)
  SELECT a.id, o.cur,
         coalesce(sum(o.s) FILTER (WHERE o.aid = a.id), 0)::bigint,
         sum(o.s)::bigint
  FROM finance.account a
  JOIN finance.account x ON x.workspace_id = a.workspace_id
                        AND (x.id = a.id OR left(x.full_path, length(a.full_path) + 1) = a.full_path || ':')
  JOIN own o ON o.aid = x.id
  WHERE a.workspace_id = p_workspace_id
  GROUP BY a.id, o.cur
$$;

-- Starter chart of accounts for an empty ledger.
CREATE FUNCTION api.finance_seed_defaults(p_workspace_id uuid, p_ctx jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE r record; v_cur text; v_n int := 0; v_parent_path text;
BEGIN
  SELECT w.base_currency::text INTO v_cur FROM core.workspace w WHERE w.id = p_workspace_id;
  IF v_cur IS NULL THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'LF404'; END IF;
  IF EXISTS (SELECT 1 FROM finance.account a WHERE a.workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'already_seeded' USING ERRCODE = 'LF409';
  END IF;
  FOR r IN
    SELECT * FROM (VALUES
      ('Assets', 'asset', true, false), ('Assets:Cash', 'asset', false, true),
      ('Assets:Bank', 'asset', true, false), ('Assets:Bank:Checking', 'asset', false, true),
      ('Assets:Bank:Savings', 'asset', false, true),
      ('Liabilities', 'liability', true, false), ('Liabilities:Credit Card', 'liability', false, true),
      ('Income', 'income', true, false), ('Income:Salary', 'income', false, false), ('Income:Other', 'income', false, false),
      ('Expenses', 'expense', true, false),
      ('Expenses:Food', 'expense', true, false), ('Expenses:Food:Groceries', 'expense', false, false),
      ('Expenses:Food:Dining Out', 'expense', false, false),
      ('Expenses:Housing', 'expense', true, false), ('Expenses:Housing:Rent', 'expense', false, false),
      ('Expenses:Housing:Utilities', 'expense', false, false),
      ('Expenses:Transport', 'expense', false, false), ('Expenses:Health', 'expense', false, false),
      ('Expenses:Shopping', 'expense', false, false), ('Expenses:Entertainment', 'expense', false, false),
      ('Expenses:Travel', 'expense', false, false), ('Expenses:Gifts and Donations', 'expense', false, false),
      ('Expenses:Other', 'expense', false, false),
      ('Equity', 'equity', true, false), ('Equity:Opening Balances', 'equity', false, false)
    ) AS v(path, kind, ph, cur) ORDER BY length(path), path
  LOOP
    v_parent_path := CASE WHEN position(':' IN r.path) > 0 THEN regexp_replace(r.path, ':[^:]*$', '') END;
    INSERT INTO finance.account (workspace_id, parent_id, name, full_path, kind, currency, is_placeholder)
    VALUES (p_workspace_id,
            (SELECT a.id FROM finance.account a WHERE a.workspace_id = p_workspace_id AND a.full_path = v_parent_path),
            regexp_replace(r.path, '^.*:', ''), r.path, r.kind, CASE WHEN r.cur THEN v_cur END, r.ph);
    v_n := v_n + 1;
  END LOOP;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.defaults_seeded', 'workspace', p_workspace_id, jsonb_build_object('accounts', v_n));
  RETURN v_n;
END $$;

-- Payees ----------------------------------------------------------------------------------------------------
CREATE FUNCTION finance.check_payee_refs(p_ws uuid, p_account uuid, p_contact uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_account IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance.account a WHERE a.id = p_account AND a.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_account' USING ERRCODE = 'LF400';
  END IF;
  IF p_contact IS NOT NULL AND NOT EXISTS (SELECT 1 FROM core.contact c WHERE c.id = p_contact AND c.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'unknown_contact' USING ERRCODE = 'LF400';
  END IF;
END $$;

CREATE FUNCTION api.payee_create(p_workspace_id uuid, p_name text, p_default_account_id uuid, p_contact_id uuid, p_ctx jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) = 0 OR length(p_name) > 200 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  PERFORM finance.check_payee_refs(p_workspace_id, p_default_account_id, p_contact_id);
  INSERT INTO finance.payee (workspace_id, name, default_account_id, contact_id)
  VALUES (p_workspace_id, btrim(p_name), p_default_account_id, p_contact_id) RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.payee_created', 'payee', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'payee_exists' USING ERRCODE = 'LF409';
END $$;

CREATE PROCEDURE api.payee_update(p_workspace_id uuid, p_payee_id uuid, p_name text, p_default_account_id uuid,
                                  p_contact_id uuid, p_archived boolean, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF length(btrim(coalesce(p_name, ''))) = 0 OR length(p_name) > 200 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  PERFORM finance.check_payee_refs(p_workspace_id, p_default_account_id, p_contact_id);
  UPDATE finance.payee SET name = btrim(p_name), default_account_id = p_default_account_id, contact_id = p_contact_id,
         archived_at = CASE WHEN p_archived THEN coalesce(archived_at, now()) END
   WHERE id = p_payee_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'payee_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.payee_updated', 'payee', p_payee_id, '{}'::jsonb);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'payee_exists' USING ERRCODE = 'LF409';
END $$;

CREATE FUNCTION api.payee_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, name text, default_account_id uuid, default_account_path text, contact_id uuid,
               contact_name text, archived_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT p.id, p.name, p.default_account_id, a.full_path, p.contact_id, c.name, p.archived_at
  FROM finance.payee p LEFT JOIN finance.account a ON a.id = p.default_account_id LEFT JOIN core.contact c ON c.id = p.contact_id
  WHERE p.workspace_id = p_workspace_id ORDER BY lower(p.name)
$$;

CREATE FUNCTION api.tag_list(p_workspace_id uuid) RETURNS TABLE (name text, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT g.name, count(t.id)
  FROM finance.tag g
  LEFT JOIN finance.transaction_tag tt ON tt.tag_id = g.id
  LEFT JOIN finance.transaction t ON t.id = tt.transaction_id AND t.status <> 'void'
  WHERE g.workspace_id = p_workspace_id GROUP BY g.name ORDER BY g.name
$$;

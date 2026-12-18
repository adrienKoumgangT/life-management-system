-- Regression tests for 0016_review_fixes.sql. Run as the owner:  make db-test-fixes
-- Everything happens inside one transaction that is rolled back at the end.
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_u2 uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_tx uuid; v_ver int; v_n int; v_status text; v_tags text[]; v_ts timestamptz; v_ok boolean;
  v_post jsonb;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('fixes-a@example.com', 'Fix A', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  v_post := jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 1000, 'currency', 'EUR'),
                              jsonb_build_object('account_id', v_chk, 'amount_minor', -1000, 'currency', 'EUR'));

  -- 1. an edit that omits status and tags keeps both
  v_tx := api.transaction_create(v_ws, v_user, DATE '2026-11-03', 'Lunch', NULL, NULL, 'cleared', NULL, v_post, ARRAY['food'], NULL, v_ctx);
  v_ver := api.transaction_update(v_ws, v_user, v_tx, 1, DATE '2026-11-03', 'Lunch', NULL, NULL, 'reconciled', NULL, v_post, ARRAY['food'], v_ctx);
  v_ver := api.transaction_update(v_ws, v_user, v_tx, v_ver, DATE '2026-11-03', 'Lunch 2', NULL, NULL, NULL, NULL, v_post, NULL, v_ctx);
  SELECT status, tags INTO v_status, v_tags FROM api.transaction_get(v_ws, v_tx);
  IF v_status <> 'reconciled' THEN RAISE EXCEPTION 'FAIL: status changed to %', v_status; END IF;
  IF v_tags IS DISTINCT FROM ARRAY['food'] THEN RAISE EXCEPTION 'FAIL: tags changed to %', v_tags; END IF;
  -- an empty array still clears the tags
  PERFORM api.transaction_update(v_ws, v_user, v_tx, v_ver, DATE '2026-11-03', 'Lunch 2', NULL, NULL, NULL, NULL, v_post, ARRAY[]::text[], v_ctx);
  SELECT tags INTO v_tags FROM api.transaction_get(v_ws, v_tx);
  IF cardinality(v_tags) <> 0 THEN RAISE EXCEPTION 'FAIL: empty tag list did not clear tags'; END IF;

  -- 2. paging with a date but no id still returns older rows
  SELECT count(*) INTO v_n FROM api.transaction_list(v_ws, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, 10, DATE '2026-12-01', NULL);
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL: date-only cursor returned % rows', v_n; END IF;

  -- 3. removing a member ends their tokens and grants
  SELECT r.user_id INTO v_u2 FROM api.user_register('fixes-b@example.com', 'Fix B', 'x', true) r;
  PERFORM api.member_add(v_ws, 'fixes-b@example.com', 'viewer');
  PERFORM api.token_create(v_u2, v_ws, 'ci', '\x01'::bytea, ARRAY['finance:report:read'], NULL);
  INSERT INTO core.resource_grant (workspace_id, resource_type, resource_id, user_id, permission) VALUES (v_ws, 'file', v_tx, v_u2, 'core:file:read');
  CALL api.member_remove(v_ws, v_u2);
  IF EXISTS (SELECT 1 FROM core.resource_grant WHERE user_id = v_u2 AND workspace_id = v_ws) THEN RAISE EXCEPTION 'FAIL: grant survived member_remove'; END IF;
  IF EXISTS (SELECT 1 FROM core.api_token WHERE user_id = v_u2 AND workspace_id = v_ws AND revoked_at IS NULL) THEN RAISE EXCEPTION 'FAIL: token survived member_remove'; END IF;

  -- 4. lockout: five counted attempts lock the account, further attempts report the expiry without counting
  FOR v_n IN 1..5 LOOP
    v_ts := api.login_attempt(v_user);
    IF v_ts IS NOT NULL THEN RAISE EXCEPTION 'FAIL: locked after only % attempts', v_n; END IF;
  END LOOP;
  v_ts := api.login_attempt(v_user);
  IF v_ts IS NULL OR v_ts <= now() THEN RAISE EXCEPTION 'FAIL: not locked after 5 attempts'; END IF;
  CALL api.login_succeeded(v_user);
  IF api.login_attempt(v_user) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: still locked after reset'; END IF;
  RAISE NOTICE 'OK: review fixes hold';
END $$;
ROLLBACK;

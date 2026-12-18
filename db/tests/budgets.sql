-- Budgets: category (with sub-categories) and tag budgets, rollover, void, validation, isolation.
-- Run as the owner:  make db-test-budgets      (one transaction, rolled back at the end)
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ws2 uuid; v_user2 uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_food uuid; v_inc uuid; v_b uuid; v_bt uuid; v_bn uuid; v_tx uuid; s record; v_ok boolean;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('budget-a@example.com', 'Budget A', 'x', true) r;
  SELECT r.user_id, r.workspace_id INTO v_user2, v_ws2 FROM api.user_register('budget-b@example.com', 'Budget B', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  SELECT id INTO v_food FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food';
  SELECT id INTO v_inc  FROM api.account_list(v_ws) WHERE full_path = 'Income:Salary';

  -- Food spending: Sep 100.00, Oct 350.00, Nov 50.00 (+ a voided 999.00 and a USD line that must not count)
  PERFORM api.transaction_create(v_ws, v_user, DATE '2026-09-10', 'S', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 10000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -10000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2026-10-10', 'O', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 35000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -35000, 'currency', 'EUR')), ARRAY['trip'], NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2026-11-10', 'N', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 5000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -5000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  v_tx := api.transaction_create(v_ws, v_user, DATE '2026-11-11', 'Void me', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 99900, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -99900, 'currency', 'EUR')), NULL, NULL, v_ctx);
  CALL api.transaction_void(v_ws, v_user, v_tx, 'test', v_ctx);

  -- A category budget covers its sub-categories; rollover carries leftovers and overspending
  v_b := api.budget_create(v_ws, v_food, NULL, 'EUR', 30000, true, DATE '2026-09-01', NULL, v_ctx);
  SELECT * INTO s FROM api.budget_status(v_ws, DATE '2026-09-15') WHERE id = v_b;   -- any day in the month works
  IF s.spent_minor <> 10000 OR s.carried_minor <> 0 OR s.remaining_minor <> 20000 THEN RAISE EXCEPTION 'FAIL: september % % %', s.spent_minor, s.carried_minor, s.remaining_minor; END IF;
  SELECT * INTO s FROM api.budget_status(v_ws, DATE '2026-10-01') WHERE id = v_b;
  IF s.carried_minor <> 20000 OR s.spent_minor <> 35000 OR s.remaining_minor <> 15000 THEN RAISE EXCEPTION 'FAIL: october % % %', s.carried_minor, s.spent_minor, s.remaining_minor; END IF;
  SELECT * INTO s FROM api.budget_status(v_ws, DATE '2026-11-01') WHERE id = v_b;
  IF s.carried_minor <> 15000 OR s.spent_minor <> 5000 OR s.remaining_minor <> 40000 THEN RAISE EXCEPTION 'FAIL: november % % % (void counted?)', s.carried_minor, s.spent_minor, s.remaining_minor; END IF;
  IF EXISTS (SELECT 1 FROM api.budget_status(v_ws, DATE '2026-08-01') WHERE id = v_b) THEN RAISE EXCEPTION 'FAIL: budget active before its start'; END IF;

  -- History matches the status month by month
  IF (SELECT array_agg(h.spent_minor ORDER BY h.month) FROM api.budget_history(v_ws, v_b, NULL, DATE '2026-11-30') h) IS DISTINCT FROM ARRAY[10000, 35000, 5000]::bigint[] THEN
    RAISE EXCEPTION 'FAIL: history spent'; END IF;
  IF (SELECT array_agg(h.carried_minor ORDER BY h.month) FROM api.budget_history(v_ws, v_b, NULL, DATE '2026-11-30') h) IS DISTINCT FROM ARRAY[0, 20000, 15000]::bigint[] THEN
    RAISE EXCEPTION 'FAIL: history carried'; END IF;
  IF (SELECT count(*) FROM api.budget_history(v_ws, v_b, DATE '2026-10-01', DATE '2026-11-30')) <> 2 THEN RAISE EXCEPTION 'FAIL: history window'; END IF;

  -- Without rollover nothing is carried; a tag budget counts only tagged transactions on expense accounts
  v_bt := api.budget_create(v_ws, NULL, '#Trip', 'EUR', 50000, false, DATE '2026-10-01', DATE '2026-10-01', v_ctx);
  SELECT * INTO s FROM api.budget_status(v_ws, DATE '2026-10-01') WHERE id = v_bt;
  IF s.tag <> 'trip' OR s.spent_minor <> 35000 OR s.carried_minor <> 0 OR s.remaining_minor <> 15000 THEN RAISE EXCEPTION 'FAIL: tag budget % % %', s.tag, s.spent_minor, s.remaining_minor; END IF;
  IF EXISTS (SELECT 1 FROM api.budget_status(v_ws, DATE '2026-11-01') WHERE id = v_bt) THEN RAISE EXCEPTION 'FAIL: budget active after its end'; END IF;

  -- Validation
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_inc, NULL, 'EUR', 100, false, DATE '2026-09-01', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: income account accepted'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_groc, 'trip', 'EUR', 100, false, DATE '2026-09-01', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: two targets accepted'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_groc, NULL, 'EUR', 0, false, DATE '2026-09-01', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: zero amount accepted'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_groc, NULL, 'EUR', 100, false, DATE '2026-09-15', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: mid-month start accepted'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_food, NULL, 'EUR', 100, false, DATE '2026-09-01', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF409' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: duplicate budget accepted'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws, v_groc, NULL, 'EUR', 100, false, DATE '2026-09-01', DATE '2026-08-01', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: end before start accepted'; END IF;

  -- Isolation: another workspace sees nothing and cannot touch it
  IF EXISTS (SELECT 1 FROM api.budget_list(v_ws2)) OR EXISTS (SELECT 1 FROM api.budget_status(v_ws2, DATE '2026-10-01')) THEN RAISE EXCEPTION 'FAIL: budgets leaked across workspaces'; END IF;
  v_ok := false; BEGIN CALL api.budget_archive(v_ws2, v_b, v_ctx); EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: archived another workspace''s budget'; END IF;
  IF (SELECT count(*) FROM api.budget_history(v_ws2, v_b, NULL, DATE '2026-11-30')) <> 0 THEN RAISE EXCEPTION 'FAIL: history leaked'; END IF;
  v_ok := false; BEGIN PERFORM api.budget_create(v_ws2, v_food, NULL, 'EUR', 100, false, DATE '2026-09-01', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: budget on another workspace''s account'; END IF;

  -- Update and archive
  CALL api.budget_update(v_ws, v_b, 40000, false, NULL, v_ctx);
  SELECT * INTO s FROM api.budget_status(v_ws, DATE '2026-11-01') WHERE id = v_b;
  IF s.amount_minor <> 40000 OR s.carried_minor <> 0 OR s.remaining_minor <> 35000 THEN RAISE EXCEPTION 'FAIL: update % % %', s.amount_minor, s.carried_minor, s.remaining_minor; END IF;
  CALL api.budget_archive(v_ws, v_b, v_ctx);
  IF EXISTS (SELECT 1 FROM api.budget_list(v_ws) WHERE id = v_b) THEN RAISE EXCEPTION 'FAIL: archived budget still listed'; END IF;
  v_bn := api.budget_create(v_ws, v_food, NULL, 'EUR', 100, false, DATE '2026-09-01', NULL, v_ctx);   -- the slot is free again
  IF v_bn IS NULL THEN RAISE EXCEPTION 'FAIL: could not recreate after archive'; END IF;

  RAISE NOTICE 'OK: budget routines hold';
END $$;
ROLLBACK;

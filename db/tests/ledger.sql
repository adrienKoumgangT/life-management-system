-- Ledger invariants. Run as the owner:  make db-test-ledger
-- Everything happens inside one transaction that is rolled back at the end.
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_inc uuid; v_card uuid; v_contact uuid; v_payee uuid; v_tx uuid; v_ver int;
  v_bal bigint; v_ok boolean;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('ledger-test@example.com', 'Ledger Test', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);

  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  SELECT id INTO v_inc  FROM api.account_list(v_ws) WHERE full_path = 'Income:Salary';
  SELECT id INTO v_card FROM api.account_list(v_ws) WHERE full_path = 'Liabilities:Credit Card';
  v_contact := api.contact_create(v_ws, 'Marco Rossi', 'person', NULL, NULL, NULL, v_ctx);
  v_payee := api.payee_create(v_ws, 'Marco (rent share)', v_groc, v_contact, v_ctx);

  -- income 2000.00, groceries 45.20 (contact auto-filled from the payee)
  PERFORM api.transaction_create(v_ws, v_user, DATE '2026-11-01', 'Salary', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_chk, 'amount_minor', 200000, 'currency', 'EUR'),
                      jsonb_build_object('account_id', v_inc, 'amount_minor', -200000, 'currency', 'EUR')), ARRAY['#Monthly'], NULL, v_ctx);
  v_tx := api.transaction_create(v_ws, v_user, DATE '2026-11-03', 'Groceries', v_payee, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 4520, 'currency', 'EUR'),
                      jsonb_build_object('account_id', v_chk, 'amount_minor', -4520, 'currency', 'EUR')), ARRAY['food', 'Food'], 'idem-1', v_ctx);

  -- idempotency: same key returns the same transaction
  IF api.transaction_create(v_ws, v_user, DATE '2026-11-03', 'Groceries', v_payee, NULL, 'cleared', NULL,
       jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 4520, 'currency', 'EUR'),
                         jsonb_build_object('account_id', v_chk, 'amount_minor', -4520, 'currency', 'EUR')), NULL, 'idem-1', v_ctx) <> v_tx THEN
    RAISE EXCEPTION 'FAIL: idempotency key created a second transaction';
  END IF;

  SELECT total_minor INTO v_bal FROM api.account_balances(v_ws, NULL) WHERE account_id = v_chk;
  IF v_bal <> 195480 THEN RAISE EXCEPTION 'FAIL: checking balance % <> 195480', v_bal; END IF;

  -- rollup: Assets total equals checking
  SELECT b.total_minor INTO v_bal FROM api.account_balances(v_ws, NULL) b JOIN api.account_list(v_ws) a ON a.id = b.account_id WHERE a.full_path = 'Assets';
  IF v_bal <> 195480 THEN RAISE EXCEPTION 'FAIL: Assets rollup % <> 195480', v_bal; END IF;

  -- unbalanced is rejected
  v_ok := false;
  BEGIN
    PERFORM api.transaction_create(v_ws, v_user, DATE '2026-11-04', 'Broken', NULL, NULL, 'cleared', NULL,
      jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 100, 'currency', 'EUR'),
                        jsonb_build_object('account_id', v_chk, 'amount_minor', -99, 'currency', 'EUR')), NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: unbalanced transaction was accepted'; END IF;

  -- placeholder accounts cannot hold postings
  v_ok := false;
  BEGIN
    PERFORM api.transaction_create(v_ws, v_user, DATE '2026-11-04', 'Placeholder', NULL, NULL, 'cleared', NULL,
      jsonb_build_array(jsonb_build_object('account_id', (SELECT id FROM api.account_list(v_ws) WHERE full_path = 'Expenses'), 'amount_minor', 100, 'currency', 'EUR'),
                        jsonb_build_object('account_id', v_chk, 'amount_minor', -100, 'currency', 'EUR')), NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: placeholder account accepted a posting'; END IF;

  -- edit with a stale version is rejected; edit with the right version bumps it and stores a revision
  v_ok := false;
  BEGIN
    PERFORM api.transaction_update(v_ws, v_user, v_tx, 99, DATE '2026-11-03', 'Groceries', v_payee, NULL, 'cleared', NULL,
      jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 5000, 'currency', 'EUR'),
                        jsonb_build_object('account_id', v_chk, 'amount_minor', -5000, 'currency', 'EUR')), NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF409' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: stale version accepted'; END IF;
  v_ver := api.transaction_update(v_ws, v_user, v_tx, 1, DATE '2026-11-03', 'Groceries (edited)', v_payee, NULL, 'cleared', NULL,
      jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 5000, 'currency', 'EUR'),
                        jsonb_build_object('account_id', v_chk, 'amount_minor', -5000, 'currency', 'EUR')), ARRAY['food'], v_ctx);
  IF v_ver <> 2 THEN RAISE EXCEPTION 'FAIL: version after edit is %', v_ver; END IF;
  IF (SELECT count(*) FROM finance.transaction_revision WHERE transaction_id = v_tx) <> 1 THEN RAISE EXCEPTION 'FAIL: revision missing'; END IF;

  -- report by contact: 50.00 sent to Marco (contact came from the payee)
  SELECT sent_minor INTO v_bal FROM api.report_by_contact(v_ws, NULL, NULL) WHERE contact_id = v_contact;
  IF v_bal <> 5000 THEN RAISE EXCEPTION 'FAIL: sent to contact % <> 5000', v_bal; END IF;

  -- void removes the transaction from balances
  CALL api.transaction_void(v_ws, v_user, v_tx, 'test', v_ctx);
  SELECT total_minor INTO v_bal FROM api.account_balances(v_ws, NULL) WHERE account_id = v_chk;
  IF v_bal <> 200000 THEN RAISE EXCEPTION 'FAIL: balance after void % <> 200000', v_bal; END IF;

  -- monthly summary
  SELECT income_minor INTO v_bal FROM api.report_monthly_summary(v_ws, NULL, NULL) WHERE month = DATE '2026-11-01';
  IF v_bal <> 200000 THEN RAISE EXCEPTION 'FAIL: monthly income % <> 200000', v_bal; END IF;

  RAISE NOTICE 'OK: ledger invariants hold';
END $$;
ROLLBACK;

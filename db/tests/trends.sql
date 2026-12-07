-- Trend routines: net worth, category series and breakdown, monthly categories, person series.  make db-test-trends
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_din uuid; v_gift uuid; v_sal uuid; v_oth uuid; v_food uuid; v_contact uuid; v_x bigint; v_n bigint;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('trends-test@example.com', 'Trends Test', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  SELECT id INTO v_din  FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Dining Out';
  SELECT id INTO v_food FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food';
  SELECT id INTO v_gift FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Gifts and Donations';
  SELECT id INTO v_sal  FROM api.account_list(v_ws) WHERE full_path = 'Income:Salary';
  SELECT id INTO v_oth  FROM api.account_list(v_ws) WHERE full_path = 'Income:Other';
  v_contact := api.contact_create(v_ws, 'Marco', 'person', NULL, NULL, NULL, v_ctx);

  -- helper: tx(date, description, debit account, credit account, amount, contact)
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-01-10', 'Salary Jan', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_chk, 'amount_minor', 200000, 'currency', 'EUR'), jsonb_build_object('account_id', v_sal, 'amount_minor', -200000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-01-15', 'Groceries Jan', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 10000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -10000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-01-20', 'Gift to Marco', NULL, v_contact, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_gift, 'amount_minor', 5000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -5000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-02-10', 'Salary Feb', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_chk, 'amount_minor', 200000, 'currency', 'EUR'), jsonb_build_object('account_id', v_sal, 'amount_minor', -200000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-02-20', 'Groceries Feb', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 15000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -15000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-02-21', 'Dinner Feb', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_din, 'amount_minor', 4000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -4000, 'currency', 'EUR')), NULL, NULL, v_ctx);
  PERFORM api.transaction_create(v_ws, v_user, DATE '2025-02-25', 'Marco pays back', NULL, v_contact, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_chk, 'amount_minor', 3000, 'currency', 'EUR'), jsonb_build_object('account_id', v_oth, 'amount_minor', -3000, 'currency', 'EUR')), NULL, NULL, v_ctx);

  -- net worth at the end of each month: Jan 2000-100-50 = 1850, Feb 1850+2000-150-40+30 = 3690, March carries forward
  SELECT net_minor INTO v_x FROM api.report_net_worth(v_ws, DATE '2025-01-01', DATE '2025-03-31') WHERE month = DATE '2025-01-01';
  IF v_x <> 185000 THEN RAISE EXCEPTION 'FAIL: net worth Jan %', v_x; END IF;
  SELECT net_minor INTO v_x FROM api.report_net_worth(v_ws, DATE '2025-01-01', DATE '2025-03-31') WHERE month = DATE '2025-02-01';
  IF v_x <> 369000 THEN RAISE EXCEPTION 'FAIL: net worth Feb %', v_x; END IF;
  SELECT net_minor INTO v_x FROM api.report_net_worth(v_ws, DATE '2025-01-01', DATE '2025-03-31') WHERE month = DATE '2025-03-01';
  IF v_x <> 369000 THEN RAISE EXCEPTION 'FAIL: net worth Mar carry-forward %', v_x; END IF;
  -- a window that starts later still includes what happened before it
  SELECT net_minor INTO v_x FROM api.report_net_worth(v_ws, DATE '2025-02-01', DATE '2025-02-28');
  IF v_x <> 369000 THEN RAISE EXCEPTION 'FAIL: net worth with later window %', v_x; END IF;

  -- category series rolls sub-accounts up: Food Jan 100.00, Feb 150.00 + 40.00
  SELECT total_minor INTO v_x FROM api.report_category_trend(v_ws, v_food, NULL, NULL) WHERE month = DATE '2025-01-01';
  IF v_x <> 10000 THEN RAISE EXCEPTION 'FAIL: Food Jan %', v_x; END IF;
  SELECT total_minor, tx_count INTO v_x, v_n FROM api.report_category_trend(v_ws, v_food, NULL, NULL) WHERE month = DATE '2025-02-01';
  IF v_x <> 19000 OR v_n <> 2 THEN RAISE EXCEPTION 'FAIL: Food Feb % (% tx)', v_x, v_n; END IF;
  -- income accounts read positive
  SELECT total_minor INTO v_x FROM api.report_category_trend(v_ws, v_sal, NULL, NULL) WHERE month = DATE '2025-01-01';
  IF v_x <> 200000 THEN RAISE EXCEPTION 'FAIL: Salary Jan %', v_x; END IF;

  -- breakdown of Food over the whole period: Groceries 250.00, Dining Out 40.00
  SELECT total_minor INTO v_x FROM api.report_category_breakdown(v_ws, v_food, NULL, NULL) WHERE child_path = 'Expenses:Food:Groceries';
  IF v_x <> 25000 THEN RAISE EXCEPTION 'FAIL: breakdown groceries %', v_x; END IF;
  SELECT total_minor INTO v_x FROM api.report_category_breakdown(v_ws, v_food, NULL, NULL) WHERE child_path = 'Expenses:Food:Dining Out';
  IF v_x <> 4000 THEN RAISE EXCEPTION 'FAIL: breakdown dining %', v_x; END IF;

  -- monthly categories at depth 2
  SELECT total_minor INTO v_x FROM api.report_category_monthly(v_ws, NULL, NULL, 2, 'expense') WHERE month = DATE '2025-02-01' AND category = 'Expenses:Food';
  IF v_x <> 19000 THEN RAISE EXCEPTION 'FAIL: monthly Food Feb %', v_x; END IF;
  SELECT total_minor INTO v_x FROM api.report_category_monthly(v_ws, NULL, NULL, 2, 'income') WHERE month = DATE '2025-01-01' AND category = 'Income:Salary';
  IF v_x <> 200000 THEN RAISE EXCEPTION 'FAIL: monthly income %', v_x; END IF;

  -- person series: sent 50.00 in January, received 30.00 in February, nothing else
  SELECT sent_minor INTO v_x FROM api.report_contact_trend(v_ws, v_contact, NULL, NULL) WHERE month = DATE '2025-01-01';
  IF v_x <> 5000 THEN RAISE EXCEPTION 'FAIL: sent Jan %', v_x; END IF;
  SELECT received_minor INTO v_x FROM api.report_contact_trend(v_ws, v_contact, NULL, NULL) WHERE month = DATE '2025-02-01';
  IF v_x <> 3000 THEN RAISE EXCEPTION 'FAIL: received Feb %', v_x; END IF;
  IF (SELECT count(*) FROM api.report_contact_trend(v_ws, v_contact, NULL, NULL)) <> 2 THEN RAISE EXCEPTION 'FAIL: expected two active months'; END IF;
  IF (SELECT count(*) FROM api.report_contact_trend(v_ws, v_contact, DATE '2025-02-01', NULL)) <> 1 THEN RAISE EXCEPTION 'FAIL: date filter on person series'; END IF;

  RAISE NOTICE 'OK: trend routines hold';
END $$;
ROLLBACK;

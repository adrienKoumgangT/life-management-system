-- Import pipeline: staging, duplicate and match detection, commit, rollback. Run as the API role:  make db-test-import
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_sal uuid; v_manual uuid; v_batch uuid; v_batch2 uuid;
  v_created int; v_linked int; v_skipped int; v_bal bigint; v_row record; v_tx record; v_ok boolean;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('import-test@example.com', 'Import Test', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  SELECT id INTO v_sal  FROM api.account_list(v_ws) WHERE full_path = 'Income:Salary';

  -- a hand-entered groceries payment of 38.76 on 2 January
  v_manual := api.transaction_create(v_ws, v_user, DATE '2025-01-02', 'Conad', NULL, NULL, 'cleared', NULL,
    jsonb_build_array(jsonb_build_object('account_id', v_groc, 'amount_minor', 3876, 'currency', 'EUR'),
                      jsonb_build_object('account_id', v_chk, 'amount_minor', -3876, 'currency', 'EUR')), NULL, NULL, v_ctx);

  v_batch := api.import_stage(v_ws, v_user, v_chk, NULL, 'jan.csv', 'csv', 'EUR', '{}'::jsonb,
    jsonb_build_array(
      jsonb_build_object('row_no', 1, 'booking_date', '2025-01-03', 'description', 'POS CONAD', 'amount_minor', -3876,
                         'fingerprint', 'fp1', 'merchant_key', 'CONAD', 'proposal', jsonb_build_object('category_account_id', v_groc)),
      jsonb_build_object('row_no', 2, 'booking_date', '2025-01-03', 'description', 'POS PULCINELLA', 'amount_minor', -1670,
                         'fingerprint', 'fp2', 'merchant_key', 'PULCINELLA', 'proposal', jsonb_build_object('category_account_id', v_groc)),
      jsonb_build_object('row_no', 3, 'booking_date', '2025-01-05', 'description', 'STIPENDIO', 'amount_minor', 150000,
                         'fingerprint', 'fp3', 'merchant_key', 'STIPENDIO', 'proposal', '{}'::jsonb)),
    '[]'::jsonb, v_ctx);

  -- row 1 matches the manual entry, row 2 is new and categorised, row 3 needs a decision
  SELECT * INTO v_row FROM api.import_rows(v_ws, v_batch) WHERE row_no = 1;
  IF v_row.dup_kind IS DISTINCT FROM 'possible' OR v_row.decision <> 'link' OR v_row.match_transaction_id <> v_manual THEN
    RAISE EXCEPTION 'FAIL: row 1 should be a possible match linked to the manual entry (%, %)', v_row.dup_kind, v_row.decision; END IF;
  SELECT * INTO v_row FROM api.import_rows(v_ws, v_batch) WHERE row_no = 2;
  IF v_row.decision IS DISTINCT FROM 'create' THEN RAISE EXCEPTION 'FAIL: row 2 should be ready to create'; END IF;
  SELECT * INTO v_row FROM api.import_rows(v_ws, v_batch) WHERE row_no = 3;
  IF v_row.decision IS NOT NULL THEN RAISE EXCEPTION 'FAIL: row 3 should be undecided'; END IF;

  -- commit is refused while a row is undecided
  v_ok := false;
  BEGIN PERFORM * FROM api.import_commit(v_ws, v_user, v_batch, v_ctx); EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: commit accepted an undecided row'; END IF;

  -- choosing a category makes row 3 ready
  CALL api.import_row_update(v_ws, v_batch, v_row.id, jsonb_build_object('category_account_id', v_sal), v_ctx);
  SELECT * INTO v_row FROM api.import_rows(v_ws, v_batch) WHERE row_no = 3;
  IF v_row.decision IS DISTINCT FROM 'create' THEN RAISE EXCEPTION 'FAIL: row 3 should be create after choosing a category'; END IF;

  SELECT c.created, c.linked, c.skipped INTO v_created, v_linked, v_skipped FROM api.import_commit(v_ws, v_user, v_batch, v_ctx) c;
  IF v_created <> 2 OR v_linked <> 1 OR v_skipped <> 0 THEN RAISE EXCEPTION 'FAIL: commit counts % % %', v_created, v_linked, v_skipped; END IF;

  -- balance: manual -38.76, created -16.70 and +1500.00
  SELECT total_minor INTO v_bal FROM api.account_balances(v_ws, NULL) WHERE account_id = v_chk;
  IF v_bal <> -3876 - 1670 + 150000 THEN RAISE EXCEPTION 'FAIL: balance after commit %', v_bal; END IF;
  SELECT * INTO v_tx FROM api.transaction_get(v_ws, v_manual);
  IF v_tx.status <> 'reconciled' THEN RAISE EXCEPTION 'FAIL: linked entry should be reconciled, is %', v_tx.status; END IF;

  -- importing the same file again: every row is an exact duplicate and skipped by default
  v_batch2 := api.import_stage(v_ws, v_user, v_chk, NULL, 'jan-again.csv', 'csv', 'EUR', '{}'::jsonb,
    jsonb_build_array(
      jsonb_build_object('row_no', 1, 'booking_date', '2025-01-03', 'description', 'POS CONAD', 'amount_minor', -3876, 'fingerprint', 'fp1', 'merchant_key', 'CONAD'),
      jsonb_build_object('row_no', 2, 'booking_date', '2025-01-03', 'description', 'POS PULCINELLA', 'amount_minor', -1670, 'fingerprint', 'fp2', 'merchant_key', 'PULCINELLA'),
      jsonb_build_object('row_no', 3, 'booking_date', '2025-01-05', 'description', 'STIPENDIO', 'amount_minor', 150000, 'fingerprint', 'fp3', 'merchant_key', 'STIPENDIO')),
    '[]'::jsonb, v_ctx);
  IF (SELECT count(*) FROM api.import_rows(v_ws, v_batch2) WHERE dup_kind = 'exact' AND decision = 'skip') <> 3 THEN
    RAISE EXCEPTION 'FAIL: re-import should be 3 exact duplicates'; END IF;
  CALL api.import_discard(v_ws, v_batch2, v_ctx);

  -- history: the next CONAD row can be categorised from what was committed
  IF NOT EXISTS (SELECT 1 FROM api.import_history(v_ws, ARRAY['PULCINELLA']) WHERE account_id = v_groc) THEN
    RAISE EXCEPTION 'FAIL: history should know PULCINELLA -> groceries'; END IF;

  -- rollback: created rows are voided, the linked entry is back to cleared
  CALL api.import_rollback(v_ws, v_user, v_batch, 'test', v_ctx);
  SELECT total_minor INTO v_bal FROM api.account_balances(v_ws, NULL) WHERE account_id = v_chk;
  IF v_bal <> -3876 THEN RAISE EXCEPTION 'FAIL: balance after rollback %', v_bal; END IF;
  SELECT * INTO v_tx FROM api.transaction_get(v_ws, v_manual);
  IF v_tx.status <> 'cleared' THEN RAISE EXCEPTION 'FAIL: linked entry should be cleared again, is %', v_tx.status; END IF;

  -- after rollback the same rows can be imported again
  v_batch2 := api.import_stage(v_ws, v_user, v_chk, NULL, 'jan-3.csv', 'csv', 'EUR', '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('row_no', 1, 'booking_date', '2025-01-03', 'description', 'POS PULCINELLA', 'amount_minor', -1670, 'fingerprint', 'fp2', 'merchant_key', 'PULCINELLA')),
    '[]'::jsonb, v_ctx);
  IF (SELECT count(*) FROM api.import_rows(v_ws, v_batch2) WHERE dup_kind = 'exact') <> 0 THEN
    RAISE EXCEPTION 'FAIL: rolled back rows should not count as duplicates'; END IF;

  RAISE NOTICE 'OK: import pipeline invariants hold';
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

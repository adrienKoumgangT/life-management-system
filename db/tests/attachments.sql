-- Attachments: link ready files to transactions, list, validation, workspace isolation.
-- Run as the owner:  make db-test-attachments      (one transaction, rolled back at the end)
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ws2 uuid; v_user2 uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_tx uuid; v_f uuid; v_fp uuid; v_f2 uuid; v_ok boolean; cnt int;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('att-a@example.com', 'Att A', 'x', true) r;
  SELECT r.user_id, r.workspace_id INTO v_user2, v_ws2 FROM api.user_register('att-b@example.com', 'Att B', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';
  v_tx := api.transaction_create(v_ws, v_user, DATE '2026-09-10', 'Shop', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 10000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -10000, 'currency', 'EUR')), NULL, NULL, v_ctx);

  v_f  := api.file_create_pending(v_ws, v_user, 'k/' || gen_random_uuid(), 'application/pdf', 'receipt.pdf');
  v_fp := api.file_create_pending(v_ws, v_user, 'k/' || gen_random_uuid(), 'application/pdf', 'pending.pdf');
  CALL api.file_mark_ready(v_ws, v_f, 1234);
  v_f2 := api.file_create_pending(v_ws2, v_user2, 'k/' || gen_random_uuid(), 'application/pdf', 'other.pdf');
  CALL api.file_mark_ready(v_ws2, v_f2, 10);

  CALL api.transaction_file_attach(v_ws, v_tx, v_f, 'receipt', v_ctx);
  CALL api.transaction_file_attach(v_ws, v_tx, v_f, 'invoice', v_ctx);   -- again: changes the kind, no duplicate
  SELECT count(*) INTO cnt FROM api.transaction_file_list(v_ws, v_tx);
  IF cnt <> 1 THEN RAISE EXCEPTION 'FAIL: expected 1 attachment, got %', cnt; END IF;
  IF (SELECT kind FROM api.transaction_file_list(v_ws, v_tx)) <> 'invoice' THEN RAISE EXCEPTION 'FAIL: kind not updated'; END IF;

  v_ok := false; BEGIN CALL api.transaction_file_attach(v_ws, v_tx, v_fp, 'receipt', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: pending file attached'; END IF;
  v_ok := false; BEGIN CALL api.transaction_file_attach(v_ws, v_tx, v_f, 'photo', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: bad kind accepted'; END IF;
  v_ok := false; BEGIN CALL api.transaction_file_attach(v_ws, v_tx, v_f2, 'receipt', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: other workspace file attached'; END IF;
  v_ok := false; BEGIN CALL api.transaction_file_attach(v_ws2, v_tx, v_f2, 'receipt', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: other workspace transaction'; END IF;
  IF EXISTS (SELECT 1 FROM api.transaction_file_list(v_ws2, v_tx)) THEN RAISE EXCEPTION 'FAIL: list leaks across workspaces'; END IF;

  CALL api.transaction_file_detach(v_ws, v_tx, v_f, v_ctx);
  IF EXISTS (SELECT 1 FROM api.transaction_file_list(v_ws, v_tx)) THEN RAISE EXCEPTION 'FAIL: still attached'; END IF;
  v_ok := false; BEGIN CALL api.transaction_file_detach(v_ws, v_tx, v_f, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: second detach'; END IF;
  IF NOT EXISTS (SELECT 1 FROM api.file_get(v_ws, v_f)) THEN RAISE EXCEPTION 'FAIL: detach deleted the file'; END IF;

  RAISE NOTICE 'OK: attachment routines hold';
END $$;
ROLLBACK;

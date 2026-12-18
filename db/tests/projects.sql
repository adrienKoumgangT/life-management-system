-- Projects: tasks, deadlines, cost from tag and manual links, void ignored, validation, isolation.
-- Run as the owner:  make db-test-projects      (one transaction, rolled back at the end)
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ws2 uuid; v_user2 uuid; v_ctx jsonb := '{}'::jsonb;
  v_chk uuid; v_groc uuid; v_pr uuid; v_t1 uuid; v_t2 uuid; v_t3 uuid; v_k1 uuid; v_k2 uuid; v_b uuid; s record; v_ok boolean; cnt int; v_c1 uuid; v_c2 uuid; v_a1 uuid; v_a2 uuid; v_i1 uuid; v_i2 uuid; v_con uuid; d jsonb;
BEGIN
  SELECT r.user_id, r.workspace_id INTO v_user, v_ws FROM api.user_register('prj-a@example.com', 'Prj A', 'x', true) r;
  SELECT r.user_id, r.workspace_id INTO v_user2, v_ws2 FROM api.user_register('prj-b@example.com', 'Prj B', 'x', true) r;
  PERFORM api.finance_seed_defaults(v_ws, v_ctx);
  SELECT id INTO v_chk  FROM api.account_list(v_ws) WHERE full_path = 'Assets:Bank:Checking';
  SELECT id INTO v_groc FROM api.account_list(v_ws) WHERE full_path = 'Expenses:Food:Groceries';

  v_t1 := api.transaction_create(v_ws, v_user, DATE '2026-09-10', 'Tagged', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 10000, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -10000, 'currency', 'EUR')), ARRAY['move'], NULL, v_ctx);
  v_t2 := api.transaction_create(v_ws, v_user, DATE '2026-09-11', 'Linked', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 2500, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -2500, 'currency', 'EUR')), NULL, NULL, v_ctx);
  v_t3 := api.transaction_create(v_ws, v_user, DATE '2026-09-12', 'Voided', NULL, NULL, 'cleared', NULL, jsonb_build_array(
    jsonb_build_object('account_id', v_groc, 'amount_minor', 999, 'currency', 'EUR'), jsonb_build_object('account_id', v_chk, 'amount_minor', -999, 'currency', 'EUR')), ARRAY['move'], NULL, v_ctx);
  CALL api.transaction_void(v_ws, v_user, v_t3, 'oops', v_ctx);

  v_b := api.budget_create(v_ws, NULL, 'move', 'EUR', 50000, false, DATE '2026-09-01', NULL, v_ctx);
  v_pr := api.project_create(v_ws, ' Moving house ', 'boxes', DATE '2026-09-01', DATE '2026-10-31', '#Move', v_b, NULL, 500000, v_ctx);
  SELECT * INTO s FROM api.project_get(v_ws, v_pr);
  IF s.name <> 'Moving house' OR s.tag <> 'move' OR s.budget_id <> v_b THEN RAISE EXCEPTION 'FAIL: project fields'; END IF;
  IF s.costs <> '[{"currency":"EUR","spent_minor":10000}]'::jsonb THEN RAISE EXCEPTION 'FAIL: tag cost % (void must be ignored)', s.costs; END IF;

  CALL api.project_tx_link(v_ws, v_pr, v_t2, v_ctx);
  CALL api.project_tx_link(v_ws, v_pr, v_t2, v_ctx);   -- idempotent
  CALL api.project_tx_link(v_ws, v_pr, v_t1, v_ctx);   -- tagged and linked: counted once
  SELECT * INTO s FROM api.project_get(v_ws, v_pr);
  IF s.costs <> '[{"currency":"EUR","spent_minor":12500}]'::jsonb THEN RAISE EXCEPTION 'FAIL: link cost %', s.costs; END IF;
  IF (SELECT via FROM api.project_transactions(v_ws, v_pr) WHERE transaction_id = v_t1) <> 'both' THEN RAISE EXCEPTION 'FAIL: via both'; END IF;
  IF (SELECT count(*) FROM api.project_transactions(v_ws, v_pr)) <> 2 THEN RAISE EXCEPTION 'FAIL: project transactions'; END IF;
  CALL api.project_tx_unlink(v_ws, v_pr, v_t2, v_ctx);
  SELECT * INTO s FROM api.project_get(v_ws, v_pr);
  IF s.costs <> '[{"currency":"EUR","spent_minor":10000}]'::jsonb THEN RAISE EXCEPTION 'FAIL: unlink cost %', s.costs; END IF;

  -- tasks and deadlines
  v_k1 := api.task_create(v_ws, v_pr, NULL, 'Book van', NULL, current_date - 2, 0, NULL, NULL, NULL, 0, v_ctx);
  v_k2 := api.task_create(v_ws, v_pr, NULL, 'Change address', 'post office', current_date + 5, 0, NULL, NULL, NULL, 0, v_ctx);
  PERFORM api.task_create(v_ws, v_pr, NULL, 'No date', NULL, NULL, 0, NULL, NULL, NULL, 0, v_ctx);
  SELECT * INTO s FROM api.project_get(v_ws, v_pr);
  IF s.tasks_open <> 3 OR s.tasks_done <> 0 OR s.tasks_overdue <> 1 OR s.next_due <> current_date - 2 THEN
    RAISE EXCEPTION 'FAIL: task counts % % % %', s.tasks_open, s.tasks_done, s.tasks_overdue, s.next_due; END IF;
  SELECT count(*) INTO cnt FROM api.task_upcoming(v_ws, current_date + 7);
  IF cnt <> 2 THEN RAISE EXCEPTION 'FAIL: upcoming %', cnt; END IF;
  IF NOT (SELECT overdue FROM api.task_upcoming(v_ws, current_date + 7) WHERE id = v_k1) THEN RAISE EXCEPTION 'FAIL: overdue flag'; END IF;
  CALL api.task_update(v_ws, v_k1, NULL, 'Book van', NULL, 'done', current_date - 2, 0, NULL, NULL, NULL, 0, v_ctx);
  SELECT * INTO s FROM api.project_get(v_ws, v_pr);
  IF s.tasks_open <> 2 OR s.tasks_done <> 1 OR s.tasks_overdue <> 0 THEN RAISE EXCEPTION 'FAIL: after done'; END IF;
  IF (SELECT completed_at FROM api.task_list(v_ws, v_pr) WHERE id = v_k1) IS NULL THEN RAISE EXCEPTION 'FAIL: completed_at'; END IF;
  CALL api.task_update(v_ws, v_k1, NULL, 'Book van', NULL, 'todo', current_date - 2, 0, NULL, NULL, NULL, 0, v_ctx);
  IF (SELECT completed_at FROM api.task_list(v_ws, v_pr) WHERE id = v_k1) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: reopen keeps completed_at'; END IF;
  CALL api.task_delete(v_ws, v_k2, v_ctx);
  IF (SELECT count(*) FROM api.task_list(v_ws, v_pr)) <> 2 THEN RAISE EXCEPTION 'FAIL: task delete'; END IF;

  -- validation
  v_ok := false; BEGIN PERFORM api.project_create(v_ws, '  ', NULL, NULL, NULL, NULL, NULL, NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: blank name'; END IF;
  v_ok := false; BEGIN PERFORM api.project_create(v_ws, 'X', NULL, DATE '2026-05-01', DATE '2026-04-01', NULL, NULL, NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: due before start'; END IF;
  v_ok := false; BEGIN CALL api.project_update(v_ws, v_pr, 'Moving house', NULL, 'bogus', NULL, NULL, NULL, NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: bad status'; END IF;
  v_ok := false; BEGIN PERFORM api.task_create(v_ws, v_pr, NULL, '', NULL, NULL, 0, NULL, NULL, NULL, 0, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: blank task'; END IF;
  v_ok := false; BEGIN PERFORM api.project_create(v_ws2, 'Other', NULL, NULL, NULL, NULL, v_b, NULL, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: other workspace budget'; END IF;

  -- isolation
  IF EXISTS (SELECT 1 FROM api.project_list(v_ws2, true)) THEN RAISE EXCEPTION 'FAIL: project list leaks'; END IF;
  v_ok := false; BEGIN PERFORM api.task_create(v_ws2, v_pr, NULL, 'x', NULL, NULL, 0, NULL, NULL, NULL, 0, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: task on other workspace project'; END IF;
  v_ok := false; BEGIN CALL api.project_tx_link(v_ws2, v_pr, v_t1, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: link across workspaces'; END IF;
  v_ok := false; BEGIN CALL api.task_update(v_ws2, v_k1, NULL, 'h', NULL, 'done', NULL, 0, NULL, NULL, NULL, 0, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: task update across workspaces'; END IF;

  -- planning: categories, activities with effort and progress, products, supplies, expenses, people, dashboard
  IF (SELECT currency FROM api.project_get(v_ws, v_pr)) <> 'EUR' THEN RAISE EXCEPTION 'FAIL: default currency'; END IF;
  v_c1 := api.category_create(v_ws, v_pr, 'Packing', v_ctx);
  v_c2 := api.category_create(v_ws, v_pr, 'Transport', v_ctx);
  v_ok := false; BEGIN PERFORM api.category_create(v_ws, v_pr, 'packing', v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF409' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: duplicate category'; END IF;
  v_a1 := api.task_create(v_ws, v_pr, v_c1, 'Pack books', NULL, NULL, 2000, NULL, 4, 'hours', 50, v_ctx);   -- progress 50 on a new task: in progress
  v_a2 := api.task_create(v_ws, v_pr, v_c2, 'Drive', NULL, NULL, 8000, 9000, 1, 'days', 0, v_ctx);           -- 8 hours
  IF (SELECT status FROM api.task_list(v_ws, v_pr) WHERE id = v_a1) <> 'doing' THEN RAISE EXCEPTION 'FAIL: progress implies doing'; END IF;
  v_i1 := api.item_create(v_ws, v_pr, v_c1, 'supply', 'Boxes', NULL, 20, 'pcs', 3000, 3600, v_ctx);
  v_i2 := api.item_create(v_ws, v_pr, NULL, 'expense', 'Parking', NULL, 1, NULL, 1500, NULL, v_ctx);
  PERFORM api.item_create(v_ws, v_pr, v_c2, 'product', 'Lock', NULL, 2, 'pcs', 1000, NULL, v_ctx);
  d := api.project_dashboard(v_ws, v_pr);
  -- estimate: tasks 0+0+0+2000+8000, items 3000+1500+1000 = 15500; actual: 9000+3600 = 12600; projected: 2000+9000+3600+1500+1000 (+0 +0) = 17100
  IF (d->>'estimate_minor')::bigint <> 15500 OR (d->>'actual_minor')::bigint <> 12600 OR (d->>'projected_minor')::bigint <> 17100 THEN
    RAISE EXCEPTION 'FAIL: dashboard totals % % %', d->>'estimate_minor', d->>'actual_minor', d->>'projected_minor'; END IF;
  IF (SELECT projected_minor FROM api.project_get(v_ws, v_pr)) <> 17100 OR (SELECT cost_minor FROM api.project_list(v_ws, false)) <> 15500 THEN RAISE EXCEPTION 'FAIL: project list totals'; END IF;
  IF (d->>'budget_minor')::bigint <> 500000 THEN RAISE EXCEPTION 'FAIL: dashboard budget'; END IF;
  IF jsonb_array_length(d->'by_kind') <> 4 THEN RAISE EXCEPTION 'FAIL: by_kind %', d->'by_kind'; END IF;
  IF (d->'effort'->>'hours')::numeric <> 4 OR (d->'effort'->>'days')::numeric <> 1 THEN RAISE EXCEPTION 'FAIL: effort %', d->'effort'; END IF;
  IF (SELECT x->>'cost_minor' FROM jsonb_array_elements(d->'by_category') x WHERE x->>'name' = 'Packing') <> '5000' THEN RAISE EXCEPTION 'FAIL: category cost %', d->'by_category'; END IF;
  -- progress: Pack books 4 h at 50 %, Drive 8 h at 0 %, plus two untouched 1-hour tasks at 0 %  => 200 / 14 = 14
  IF (d->>'progress')::int <> 14 THEN RAISE EXCEPTION 'FAIL: overall progress %', d->>'progress'; END IF;
  CALL api.task_update(v_ws, v_a2, v_c2, 'Drive', NULL, 'done', NULL, 8000, 9000, 1, 'days', 10, v_ctx);   -- done forces 100 %
  IF (SELECT progress FROM api.task_list(v_ws, v_pr) WHERE id = v_a2) <> 100 THEN RAISE EXCEPTION 'FAIL: done means 100 percent'; END IF;
  CALL api.task_update(v_ws, v_a2, v_c2, 'Drive', NULL, 'doing', NULL, 8000, 9000, 1, 'days', 100, v_ctx);  -- 100 % means done
  IF (SELECT status FROM api.task_list(v_ws, v_pr) WHERE id = v_a2) <> 'done' THEN RAISE EXCEPTION 'FAIL: 100 percent means done'; END IF;
  v_ok := false; BEGIN PERFORM api.task_create(v_ws, v_pr, NULL, 'bad', NULL, NULL, 0, NULL, NULL, NULL, 101, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: progress over 100'; END IF;
  v_ok := false; BEGIN PERFORM api.item_create(v_ws, v_pr, NULL, 'service', 'x', NULL, 1, NULL, 0, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: bad item kind'; END IF;
  v_ok := false; BEGIN PERFORM api.item_create(v_ws, v_pr, NULL, 'supply', 'x', NULL, 0, NULL, 0, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: zero quantity'; END IF;
  v_ok := false; BEGIN PERFORM api.item_create(v_ws, v_pr, NULL, 'supply', 'x', NULL, 1, NULL, -5, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: negative cost'; END IF;
  v_ok := false; BEGIN PERFORM api.item_create(v_ws2, v_pr, NULL, 'supply', 'x', NULL, 1, NULL, 0, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: item on other workspace project'; END IF;
  v_ok := false; BEGIN CALL api.item_update(v_ws2, v_i1, NULL, 'h', NULL, 1, NULL, 0, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: item update across workspaces'; END IF;
  v_ok := false; BEGIN PERFORM api.task_create(v_ws, v_pr, gen_random_uuid(), 'x', NULL, NULL, 0, NULL, NULL, NULL, 0, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: unknown category'; END IF;
  CALL api.item_update(v_ws, v_i2, v_c1, 'Parking', NULL, 1, NULL, 1500, 1800, v_ctx);
  IF (SELECT price_minor FROM api.item_list(v_ws, v_pr) WHERE id = v_i2) <> 1800 THEN RAISE EXCEPTION 'FAIL: item update'; END IF;
  -- people
  v_con := api.contact_create(v_ws, 'Sam', 'person', NULL, NULL, NULL, v_ctx);
  CALL api.project_person_set(v_ws, v_pr, v_con, 'Driver', v_ctx);
  CALL api.project_person_set(v_ws, v_pr, v_con, 'Mover', v_ctx);   -- again: changes the role
  IF (SELECT count(*) FROM api.project_person_list(v_ws, v_pr)) <> 1 OR (SELECT role FROM api.project_person_list(v_ws, v_pr)) <> 'Mover' THEN RAISE EXCEPTION 'FAIL: people'; END IF;
  v_ok := false; BEGIN CALL api.project_person_set(v_ws2, v_pr, v_con, NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: person across workspaces'; END IF;
  IF (api.project_dashboard(v_ws, v_pr)->>'people')::int <> 1 THEN RAISE EXCEPTION 'FAIL: people count'; END IF;
  -- deleting a category keeps its lines
  CALL api.category_delete(v_ws, v_c1, v_ctx);
  IF (SELECT category_id FROM api.item_list(v_ws, v_pr) WHERE id = v_i1) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: item kept its category'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(api.project_dashboard(v_ws, v_pr)->'by_category') x WHERE x->>'name' = 'Uncategorised') THEN RAISE EXCEPTION 'FAIL: uncategorised group'; END IF;
  CALL api.item_delete(v_ws, v_i1, v_ctx);
  CALL api.project_person_remove(v_ws, v_pr, v_con, v_ctx);
  v_ok := false; BEGIN CALL api.project_person_remove(v_ws, v_pr, v_con, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: remove person twice'; END IF;

  -- archive hides, delete cascades
  CALL api.project_update(v_ws, v_pr, 'Moving house', 'boxes', 'archived', NULL, NULL, 'move', v_b, 500000, v_ctx);
  IF EXISTS (SELECT 1 FROM api.project_list(v_ws, false)) THEN RAISE EXCEPTION 'FAIL: archived still listed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM api.project_list(v_ws, true)) THEN RAISE EXCEPTION 'FAIL: archived missing with include'; END IF;
  CALL api.project_delete(v_ws, v_pr, v_ctx);
  IF EXISTS (SELECT 1 FROM projects.task WHERE project_id = v_pr) THEN RAISE EXCEPTION 'FAIL: tasks survive delete'; END IF;
  IF NOT EXISTS (SELECT 1 FROM api.transaction_get(v_ws, v_t1)) THEN RAISE EXCEPTION 'FAIL: delete removed a transaction'; END IF;

  RAISE NOTICE 'OK: project routines hold';
END $$;
ROLLBACK;

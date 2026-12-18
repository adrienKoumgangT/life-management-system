-- AI providers: create, default handling, key never listed, update keeps/clears key, isolation.
-- Run as the owner:  make db-test-ai      (one transaction, rolled back at the end)
BEGIN;
DO $$
DECLARE
  v_user uuid; v_ws uuid; v_ws2 uuid; v_user2 uuid; v_ctx jsonb := '{}'::jsonb; v_a uuid; v_b uuid; v_ok boolean; r record;
BEGIN
  SELECT x.user_id, x.workspace_id INTO v_user, v_ws FROM api.user_register('ai-a@example.com', 'AI A', 'x', true) x;
  SELECT x.user_id, x.workspace_id INTO v_user2, v_ws2 FROM api.user_register('ai-b@example.com', 'AI B', 'x', true) x;
  v_a := api.ai_provider_create(v_ws, 'Claude', 'anthropic', 'https://api.anthropic.com/', 'claude-sonnet-5-5', '\x0102', v_ctx);
  v_b := api.ai_provider_create(v_ws, 'Local', 'openai_compat', 'http://host.docker.internal:11434/v1', 'llama3.1', NULL, v_ctx);
  IF NOT (SELECT is_default FROM api.ai_provider_list(v_ws) WHERE id = v_a) THEN RAISE EXCEPTION 'FAIL: first provider is default'; END IF;
  IF (SELECT is_default FROM api.ai_provider_list(v_ws) WHERE id = v_b) THEN RAISE EXCEPTION 'FAIL: second is not default'; END IF;
  IF (SELECT base_url FROM api.ai_provider_list(v_ws) WHERE id = v_a) <> 'https://api.anthropic.com' THEN RAISE EXCEPTION 'FAIL: trailing slash kept'; END IF;
  IF NOT (SELECT has_key FROM api.ai_provider_list(v_ws) WHERE id = v_a) OR (SELECT has_key FROM api.ai_provider_list(v_ws) WHERE id = v_b) THEN RAISE EXCEPTION 'FAIL: has_key'; END IF;
  SELECT * INTO r FROM api.ai_provider_get(v_ws, NULL);
  IF r.id <> v_a OR r.api_key_enc <> '\x0102'::bytea THEN RAISE EXCEPTION 'FAIL: default get'; END IF;
  v_ok := false; BEGIN PERFORM api.ai_provider_create(v_ws, 'claude', 'anthropic', 'https://x', 'm', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF409' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: duplicate name'; END IF;
  v_ok := false; BEGIN PERFORM api.ai_provider_create(v_ws, 'Bad', 'anthropic', 'ftp://x', 'm', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: bad url'; END IF;
  v_ok := false; BEGIN PERFORM api.ai_provider_create(v_ws, 'Bad', 'gemini', 'https://x', 'm', NULL, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF400' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: bad kind'; END IF;

  CALL api.ai_provider_update(v_ws, v_a, 'Claude', 'https://api.anthropic.com', 'claude-opus-5-5', NULL, false, true, v_ctx);   -- keeps the key
  IF (SELECT api_key_enc FROM api.ai_provider_get(v_ws, v_a)) <> '\x0102'::bytea THEN RAISE EXCEPTION 'FAIL: key kept on update'; END IF;
  CALL api.ai_provider_update(v_ws, v_a, 'Claude', 'https://api.anthropic.com', 'claude-opus-5-5', '\x0304', false, true, v_ctx);
  IF (SELECT api_key_enc FROM api.ai_provider_get(v_ws, v_a)) <> '\x0304'::bytea THEN RAISE EXCEPTION 'FAIL: key replaced'; END IF;
  CALL api.ai_provider_update(v_ws, v_a, 'Claude', 'https://api.anthropic.com', 'claude-opus-5-5', NULL, true, true, v_ctx);
  IF (SELECT api_key_enc FROM api.ai_provider_get(v_ws, v_a)) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: key cleared'; END IF;

  CALL api.ai_provider_set_default(v_ws, v_b, v_ctx);
  IF (SELECT id FROM api.ai_provider_get(v_ws, NULL)) <> v_b THEN RAISE EXCEPTION 'FAIL: default switched'; END IF;
  CALL api.ai_provider_delete(v_ws, v_b, v_ctx);
  IF (SELECT id FROM api.ai_provider_get(v_ws, NULL)) <> v_a THEN RAISE EXCEPTION 'FAIL: default moves on delete'; END IF;

  IF EXISTS (SELECT 1 FROM api.ai_provider_list(v_ws2)) OR EXISTS (SELECT 1 FROM api.ai_provider_get(v_ws2, v_a)) THEN RAISE EXCEPTION 'FAIL: isolation'; END IF;
  v_ok := false; BEGIN CALL api.ai_provider_delete(v_ws2, v_a, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: delete across workspaces'; END IF;
  v_ok := false; BEGIN CALL api.ai_provider_set_default(v_ws2, v_a, v_ctx);
  EXCEPTION WHEN SQLSTATE 'LF404' THEN v_ok := true; END; IF NOT v_ok THEN RAISE EXCEPTION 'FAIL: default across workspaces'; END IF;
  RAISE NOTICE 'OK: ai provider routines hold';
END $$;
ROLLBACK;

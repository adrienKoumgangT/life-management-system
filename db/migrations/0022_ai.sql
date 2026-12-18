-- AI providers: which language model the workspace talks to (Claude, OpenAI, Gemini, DeepSeek, a local model, ...).
-- Two wire formats cover them all: `anthropic` (Claude's Messages API) and `openai_compat` (OpenAI's chat completions API,
-- which OpenAI, Gemini, DeepSeek, Ollama, LM Studio, vLLM and others also speak).
-- The API key is encrypted by the application before it reaches the database and is never returned by a list routine.
-- Managing providers needs `core:ai:manage`; using the AI features needs `core:ai:use`.

INSERT INTO core.role_permission (role, permission)
SELECT r, 'core:ai:manage' FROM (VALUES ('owner'), ('admin')) AS x(r);
INSERT INTO core.role_permission (role, permission)
SELECT r, 'core:ai:use' FROM (VALUES ('owner'), ('admin'), ('member')) AS x(r);

CREATE TABLE core.ai_provider (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
  kind         text NOT NULL CHECK (kind IN ('anthropic', 'openai_compat')),
  base_url     text NOT NULL CHECK (base_url ~ '^https?://' AND length(base_url) <= 300),
  model        text NOT NULL CHECK (btrim(model) <> '' AND length(model) <= 200),
  api_key_enc  bytea,
  is_default   boolean NOT NULL DEFAULT false,
  enabled      boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ai_provider_name_uq ON core.ai_provider (workspace_id, lower(name));
CREATE UNIQUE INDEX ai_provider_default_uq ON core.ai_provider (workspace_id) WHERE is_default;

CREATE FUNCTION api.ai_provider_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, name text, kind text, base_url text, model text, has_key boolean, is_default boolean, enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT p.id, p.name, p.kind, p.base_url, p.model, p.api_key_enc IS NOT NULL, p.is_default, p.enabled
  FROM core.ai_provider p WHERE p.workspace_id = p_workspace_id ORDER BY p.is_default DESC, p.name
$$;

-- For the application only: includes the encrypted key. p_provider_id NULL = the default provider.
CREATE FUNCTION api.ai_provider_get(p_workspace_id uuid, p_provider_id uuid)
RETURNS TABLE (id uuid, name text, kind text, base_url text, model text, api_key_enc bytea, enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT p.id, p.name, p.kind, p.base_url, p.model, p.api_key_enc, p.enabled
  FROM core.ai_provider p
  WHERE p.workspace_id = p_workspace_id AND ((p_provider_id IS NULL AND p.is_default) OR p.id = p_provider_id)
$$;

CREATE FUNCTION api.ai_provider_create(p_workspace_id uuid, p_name text, p_kind text, p_base_url text, p_model text,
                                       p_api_key_enc bytea, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid; v_first boolean;
BEGIN
  v_first := NOT EXISTS (SELECT 1 FROM core.ai_provider WHERE workspace_id = p_workspace_id);
  INSERT INTO core.ai_provider (workspace_id, name, kind, base_url, model, api_key_enc, is_default)
  VALUES (p_workspace_id, btrim(p_name), p_kind, regexp_replace(btrim(p_base_url), '/+$', ''), btrim(p_model), p_api_key_enc, v_first)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'ai.provider_created', 'ai_provider', v_id, jsonb_build_object('kind', p_kind, 'model', p_model));
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'ai_provider_exists' USING ERRCODE = 'LF409';
  WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'invalid_ai_provider' USING ERRCODE = 'LF400';
END $$;

-- p_api_key_enc NULL keeps the stored key; p_clear_key removes it.
CREATE PROCEDURE api.ai_provider_update(p_workspace_id uuid, p_provider_id uuid, p_name text, p_base_url text, p_model text,
                                        p_api_key_enc bytea, p_clear_key boolean, p_enabled boolean, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.ai_provider SET name = btrim(p_name), base_url = regexp_replace(btrim(p_base_url), '/+$', ''), model = btrim(p_model),
         api_key_enc = CASE WHEN p_clear_key THEN NULL ELSE coalesce(p_api_key_enc, api_key_enc) END, enabled = p_enabled
   WHERE id = p_provider_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ai_provider_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'ai.provider_updated', 'ai_provider', p_provider_id, jsonb_build_object('model', p_model, 'key_changed', p_api_key_enc IS NOT NULL OR p_clear_key));
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'ai_provider_exists' USING ERRCODE = 'LF409';
  WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'invalid_ai_provider' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.ai_provider_set_default(p_workspace_id uuid, p_provider_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.ai_provider WHERE id = p_provider_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'ai_provider_not_found' USING ERRCODE = 'LF404';
  END IF;
  UPDATE core.ai_provider SET is_default = false WHERE workspace_id = p_workspace_id AND is_default;
  UPDATE core.ai_provider SET is_default = true WHERE id = p_provider_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'ai.provider_default_set', 'ai_provider', p_provider_id, '{}'::jsonb);
END $$;

-- Deleting the default makes another provider the default.
CREATE PROCEDURE api.ai_provider_delete(p_workspace_id uuid, p_provider_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_was_default boolean;
BEGIN
  DELETE FROM core.ai_provider WHERE id = p_provider_id AND workspace_id = p_workspace_id RETURNING is_default INTO v_was_default;
  IF NOT FOUND THEN RAISE EXCEPTION 'ai_provider_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_was_default THEN
    UPDATE core.ai_provider SET is_default = true
     WHERE id = (SELECT id FROM core.ai_provider WHERE workspace_id = p_workspace_id ORDER BY created_at LIMIT 1);
  END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'ai.provider_deleted', 'ai_provider', p_provider_id, '{}'::jsonb);
END $$;

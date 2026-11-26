-- Personal access tokens ---------------------------------------------------------------------------------
CREATE FUNCTION api.token_create(p_user_id uuid, p_workspace_id uuid, p_name text, p_secret_hash bytea,
                                 p_scopes text[], p_expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.membership m WHERE m.user_id = p_user_id AND m.workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'not_a_member' USING ERRCODE = 'LF403';
  END IF;
  INSERT INTO core.api_token (user_id, workspace_id, name, secret_hash, scopes, expires_at)
  VALUES (p_user_id, p_workspace_id, btrim(p_name), p_secret_hash, p_scopes, p_expires_at) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION api.token_list(p_user_id uuid)
RETURNS TABLE (id uuid, name text, workspace_id uuid, scopes text[], expires_at timestamptz,
               last_used_at timestamptz, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.id, t.name, t.workspace_id, t.scopes, t.expires_at, t.last_used_at, t.created_at
  FROM core.api_token t WHERE t.user_id = p_user_id AND t.revoked_at IS NULL ORDER BY t.created_at DESC
$$;

CREATE PROCEDURE api.token_revoke(p_user_id uuid, p_token_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.api_token SET revoked_at = now() WHERE id = p_token_id AND user_id = p_user_id AND revoked_at IS NULL;
END $$;

CREATE FUNCTION api.token_resolve(p_token_id uuid, p_secret_hash bytea)
RETURNS TABLE (token_id uuid, user_id uuid, workspace_id uuid, scopes text[], email text, display_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH upd AS (
    UPDATE core.api_token t SET last_used_at = now()
      FROM core.app_user u
     WHERE t.id = p_token_id AND t.secret_hash = p_secret_hash AND t.user_id = u.id AND u.status = 'active'
       AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
    RETURNING t.id AS tid, u.id AS uid, t.workspace_id AS wid, t.scopes AS sc, u.email AS em, u.display_name AS dn)
  SELECT tid, uid, wid, sc, em, dn FROM upd
$$;

-- Files ------------------------------------------------------------------------------------------------------------
CREATE FUNCTION api.file_create_pending(p_workspace_id uuid, p_user_id uuid, p_storage_key text,
                                        p_mime_type text, p_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO core.file (workspace_id, uploaded_by, storage_key, mime_type, original_name)
  VALUES (p_workspace_id, p_user_id, p_storage_key, p_mime_type, left(p_name, 255)) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION api.file_get(p_workspace_id uuid, p_file_id uuid)
RETURNS TABLE (id uuid, storage_key text, status text, mime_type text, size_bytes bigint,
               original_name text, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT f.id, f.storage_key, f.status, f.mime_type, f.size_bytes, f.original_name, f.created_at
  FROM core.file f WHERE f.workspace_id = p_workspace_id AND f.id = p_file_id
$$;

CREATE PROCEDURE api.file_mark_ready(p_workspace_id uuid, p_file_id uuid, p_size bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.file SET status = 'ready', size_bytes = p_size, ready_at = now()
   WHERE workspace_id = p_workspace_id AND id = p_file_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'LF404'; END IF;
END $$;

CREATE PROCEDURE api.file_delete(p_workspace_id uuid, p_file_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM core.file WHERE workspace_id = p_workspace_id AND id = p_file_id;
END $$;

CREATE FUNCTION api.file_list(p_workspace_id uuid, p_limit int)
RETURNS TABLE (id uuid, storage_key text, status text, mime_type text, size_bytes bigint,
               original_name text, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT f.id, f.storage_key, f.status, f.mime_type, f.size_bytes, f.original_name, f.created_at
  FROM core.file f WHERE f.workspace_id = p_workspace_id AND f.status = 'ready'
  ORDER BY f.created_at DESC LIMIT least(greatest(p_limit, 1), 200)
$$;

-- Audit: append-only, hash-chained ---------------------------------------------------------------------------
CREATE FUNCTION api.audit_record(p_workspace_id uuid, p_actor_user_id uuid, p_actor_token_id uuid, p_action text,
                                 p_resource_type text, p_resource_id uuid, p_ip text, p_request_id text,
                                 p_metadata jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE
  v_prev bytea; v_hash bytea; v_id bigint; v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_advisory_xact_lock(727001);  -- serialise writers so the chain has one order
  SELECT a.hash INTO v_prev FROM core.audit_event a ORDER BY a.id DESC LIMIT 1;
  v_hash := sha256(coalesce(v_prev, '\x'::bytea) || convert_to(concat_ws('|',
              p_workspace_id, p_actor_user_id, p_actor_token_id, p_action, p_resource_type, p_resource_id,
              extract(epoch FROM v_now)::text, p_metadata::text), 'UTF8'));
  INSERT INTO core.audit_event (workspace_id, actor_user_id, actor_token_id, action, resource_type, resource_id,
                                ip, request_id, metadata, prev_hash, hash, occurred_at)
  VALUES (p_workspace_id, p_actor_user_id, p_actor_token_id, p_action, p_resource_type, p_resource_id,
          p_ip, p_request_id, p_metadata, v_prev, v_hash, v_now)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION api.audit_list(p_workspace_id uuid, p_limit int, p_before bigint)
RETURNS TABLE (id bigint, occurred_at timestamptz, actor_email text, action text, resource_type text,
               resource_id uuid, ip text, metadata jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT a.id, a.occurred_at, u.email, a.action, a.resource_type, a.resource_id, a.ip, a.metadata
  FROM core.audit_event a LEFT JOIN core.app_user u ON u.id = a.actor_user_id
  WHERE a.workspace_id = p_workspace_id AND (p_before IS NULL OR a.id < p_before)
  ORDER BY a.id DESC LIMIT least(greatest(p_limit, 1), 200)
$$;

CREATE FUNCTION api.audit_verify_chain() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE r record; v_prev bytea; v_expected bytea;
BEGIN
  FOR r IN SELECT * FROM core.audit_event ORDER BY id LOOP
    v_expected := sha256(coalesce(v_prev, '\x'::bytea) || convert_to(concat_ws('|',
                    r.workspace_id, r.actor_user_id, r.actor_token_id, r.action, r.resource_type, r.resource_id,
                    extract(epoch FROM r.occurred_at)::text, r.metadata::text), 'UTF8'));
    IF r.hash IS DISTINCT FROM v_expected THEN RETURN false; END IF;
    v_prev := r.hash;
  END LOOP;
  RETURN true;
END $$;

-- Outbox (dispatcher arrives with the first cross-module consumer) -------------------------------------------
CREATE FUNCTION api.outbox_publish(p_workspace_id uuid, p_topic text, p_payload jsonb) RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  INSERT INTO core.outbox_event (workspace_id, topic, payload) VALUES (p_workspace_id, p_topic, p_payload) RETURNING id
$$;

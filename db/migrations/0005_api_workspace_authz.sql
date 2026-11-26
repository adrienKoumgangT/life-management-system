CREATE FUNCTION api.workspace_create(p_user_id uuid, p_name text, p_currency text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_ws uuid;
BEGIN
  IF length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'LF400'; END IF;
  IF p_currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'invalid_currency' USING ERRCODE = 'LF400'; END IF;
  INSERT INTO core.workspace (name, base_currency) VALUES (btrim(p_name), p_currency) RETURNING id INTO v_ws;
  INSERT INTO core.membership (workspace_id, user_id, role) VALUES (v_ws, p_user_id, 'owner');
  RETURN v_ws;
END $$;

CREATE FUNCTION api.workspace_list(p_user_id uuid)
RETURNS TABLE (id uuid, name text, base_currency text, role text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT w.id, w.name, w.base_currency::text, m.role
  FROM core.membership m JOIN core.workspace w ON w.id = m.workspace_id
  WHERE m.user_id = p_user_id ORDER BY m.created_at
$$;

CREATE FUNCTION api.member_list(p_workspace_id uuid)
RETURNS TABLE (user_id uuid, email text, display_name text, role text, joined_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT u.id, u.email, u.display_name, m.role, m.created_at
  FROM core.membership m JOIN core.app_user u ON u.id = m.user_id
  WHERE m.workspace_id = p_workspace_id ORDER BY m.created_at
$$;

CREATE FUNCTION api.member_add(p_workspace_id uuid, p_email text, p_role text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  SELECT u.id INTO v_user FROM core.app_user u WHERE u.email = lower(btrim(p_email)) AND u.status = 'active';
  IF v_user IS NULL THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'LF404'; END IF;
  INSERT INTO core.membership (workspace_id, user_id, role) VALUES (p_workspace_id, v_user, p_role);
  RETURN v_user;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'already_member' USING ERRCODE = 'LF409';
  WHEN foreign_key_violation THEN RAISE EXCEPTION 'invalid_role' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.member_set_role(p_workspace_id uuid, p_user_id uuid, p_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_current text;
BEGIN
  SELECT m.role INTO v_current FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.user_id = p_user_id FOR UPDATE;
  IF v_current IS NULL THEN RAISE EXCEPTION 'member_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_current = 'owner' AND p_role <> 'owner'
     AND (SELECT count(*) FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.role = 'owner') = 1 THEN
    RAISE EXCEPTION 'last_owner' USING ERRCODE = 'LF409';
  END IF;
  UPDATE core.membership SET role = p_role WHERE workspace_id = p_workspace_id AND user_id = p_user_id;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'invalid_role' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.member_remove(p_workspace_id uuid, p_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_current text;
BEGIN
  SELECT m.role INTO v_current FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.user_id = p_user_id FOR UPDATE;
  IF v_current IS NULL THEN RAISE EXCEPTION 'member_not_found' USING ERRCODE = 'LF404'; END IF;
  IF v_current = 'owner'
     AND (SELECT count(*) FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.role = 'owner') = 1 THEN
    RAISE EXCEPTION 'last_owner' USING ERRCODE = 'LF409';
  END IF;
  DELETE FROM core.membership WHERE workspace_id = p_workspace_id AND user_id = p_user_id;
  UPDATE core.session SET workspace_id = NULL WHERE user_id = p_user_id AND workspace_id = p_workspace_id;
END $$;

-- Authorization ----------------------------------------------------------------------------------------
CREATE FUNCTION api.authz_permissions(p_user_id uuid, p_workspace_id uuid) RETURNS SETOF text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT rp.permission FROM core.membership m JOIN core.role_permission rp ON rp.role = m.role
  WHERE m.user_id = p_user_id AND m.workspace_id = p_workspace_id ORDER BY rp.permission
$$;

CREATE FUNCTION api.authz_grant_exists(p_workspace_id uuid, p_user_id uuid, p_resource_type text,
                                       p_resource_id uuid, p_permission text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM core.resource_grant g
                 WHERE g.workspace_id = p_workspace_id AND g.user_id = p_user_id
                   AND g.resource_type = p_resource_type AND g.resource_id = p_resource_id AND g.permission = p_permission)
$$;

CREATE PROCEDURE api.grant_add(p_workspace_id uuid, p_user_id uuid, p_resource_type text, p_resource_id uuid, p_permission text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.membership m WHERE m.workspace_id = p_workspace_id AND m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'not_a_member' USING ERRCODE = 'LF403';
  END IF;
  INSERT INTO core.resource_grant (workspace_id, resource_type, resource_id, user_id, permission)
  VALUES (p_workspace_id, p_resource_type, p_resource_id, p_user_id, p_permission) ON CONFLICT DO NOTHING;
END $$;

CREATE PROCEDURE api.grant_remove(p_workspace_id uuid, p_user_id uuid, p_resource_type text, p_resource_id uuid, p_permission text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM core.resource_grant WHERE workspace_id = p_workspace_id AND user_id = p_user_id
     AND resource_type = p_resource_type AND resource_id = p_resource_id AND permission = p_permission;
END $$;

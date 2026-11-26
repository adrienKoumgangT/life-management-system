-- Interface functions/procedures for users, credentials and sessions.
-- Conventions: SECURITY DEFINER, pinned search_path, p_ parameters, custom SQLSTATEs:
--   LF400 bad input | LF403 forbidden | LF404 not found | LF409 conflict | LF423 locked

CREATE FUNCTION api.health() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT 1 $$;

CREATE FUNCTION api.setup_needed() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM core.app_user)
$$;

CREATE FUNCTION api.user_register(p_email text, p_display_name text, p_password_hash text, p_allow_more boolean)
RETURNS TABLE (user_id uuid, workspace_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_email text := lower(btrim(p_email));
  v_user  uuid;
  v_ws    uuid;
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = 'LF400';
  END IF;
  IF length(btrim(p_display_name)) = 0 THEN
    RAISE EXCEPTION 'invalid_display_name' USING ERRCODE = 'LF400';
  END IF;
  IF NOT p_allow_more AND EXISTS (SELECT 1 FROM core.app_user) THEN
    RAISE EXCEPTION 'registration_closed' USING ERRCODE = 'LF403';
  END IF;

  INSERT INTO core.app_user (email, display_name) VALUES (v_email, btrim(p_display_name)) RETURNING id INTO v_user;
  INSERT INTO core.credential (user_id, kind, secret) VALUES (v_user, 'password', convert_to(p_password_hash, 'UTF8'));
  INSERT INTO core.workspace (name) VALUES (btrim(p_display_name) || '''s workspace') RETURNING id INTO v_ws;
  INSERT INTO core.membership (workspace_id, user_id, role) VALUES (v_ws, v_user, 'owner');
  RETURN QUERY SELECT v_user, v_ws;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'email_taken' USING ERRCODE = 'LF409';
END $$;

CREATE FUNCTION api.user_auth_get(p_email text)
RETURNS TABLE (id uuid, email text, display_name text, status text, password_hash text,
               failed_logins int, locked_until timestamptz, totp_enabled boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT u.id, u.email, u.display_name, u.status, convert_from(c.secret, 'UTF8'),
         u.failed_logins, u.locked_until,
         EXISTS (SELECT 1 FROM core.credential t WHERE t.user_id = u.id AND t.kind = 'totp' AND t.verified)
  FROM core.app_user u
  LEFT JOIN core.credential c ON c.user_id = u.id AND c.kind = 'password'
  WHERE u.email = lower(btrim(p_email))
$$;

CREATE FUNCTION api.user_get(p_user_id uuid)
RETURNS TABLE (id uuid, email text, display_name text, locale text, timezone text,
               locked_until timestamptz, totp_enabled boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT u.id, u.email, u.display_name, u.locale, u.timezone, u.locked_until,
         EXISTS (SELECT 1 FROM core.credential t WHERE t.user_id = u.id AND t.kind = 'totp' AND t.verified)
  FROM core.app_user u WHERE u.id = p_user_id
$$;

CREATE FUNCTION api.user_password_hash(p_user_id uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT convert_from(c.secret, 'UTF8') FROM core.credential c WHERE c.user_id = p_user_id AND c.kind = 'password'
$$;

-- Lockout: 5 failures, then 30s doubling up to 1h.
CREATE PROCEDURE api.login_failed(p_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.app_user
     SET failed_logins = failed_logins + 1,
         locked_until  = CASE WHEN failed_logins + 1 >= 5
                              THEN now() + make_interval(secs => least(3600, 30 * power(2, failed_logins + 1 - 5)))
                              ELSE locked_until END
   WHERE id = p_user_id;
END $$;

CREATE PROCEDURE api.login_succeeded(p_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.app_user SET failed_logins = 0, locked_until = NULL WHERE id = p_user_id;
END $$;

-- Sessions ---------------------------------------------------------------------------------------
CREATE PROCEDURE api.session_create(p_user_id uuid, p_id_hash bytea, p_ip text, p_user_agent text,
                                    p_ttl_seconds int, p_mfa_pending boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  INSERT INTO core.session (id_hash, user_id, workspace_id, ip, user_agent, mfa_pending, last_strong_auth_at, expires_at)
  VALUES (p_id_hash, p_user_id,
          (SELECT m.workspace_id FROM core.membership m WHERE m.user_id = p_user_id ORDER BY m.created_at LIMIT 1),
          p_ip, left(p_user_agent, 300), p_mfa_pending,
          CASE WHEN p_mfa_pending THEN NULL ELSE now() END,
          now() + make_interval(secs => p_ttl_seconds));
END $$;

-- Validates and touches a session (idle timeout 14 days, absolute expiry from expires_at).
CREATE FUNCTION api.session_resolve(p_id_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, email text, display_name text, workspace_id uuid,
               mfa_pending boolean, last_strong_auth_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH upd AS (
    UPDATE core.session s SET last_seen_at = now()
      FROM core.app_user u
     WHERE s.id_hash = p_id_hash AND s.user_id = u.id AND u.status = 'active'
       AND s.revoked_at IS NULL AND s.expires_at > now()
       AND s.last_seen_at > now() - interval '14 days'
    RETURNING s.id AS sid, u.id AS uid, u.email AS em, u.display_name AS dn,
              s.workspace_id AS wid, s.mfa_pending AS mp, s.last_strong_auth_at AS la)
  SELECT sid, uid, em, dn, wid, mp, la FROM upd
$$;

CREATE FUNCTION api.session_list(p_user_id uuid, p_current_hash bytea)
RETURNS TABLE (id uuid, ip text, user_agent text, created_at timestamptz, last_seen_at timestamptz,
               expires_at timestamptz, is_current boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT s.id, s.ip, s.user_agent, s.created_at, s.last_seen_at, s.expires_at, (s.id_hash = p_current_hash)
  FROM core.session s
  WHERE s.user_id = p_user_id AND s.revoked_at IS NULL AND s.expires_at > now() AND NOT s.mfa_pending
  ORDER BY s.last_seen_at DESC
$$;

CREATE PROCEDURE api.session_revoke(p_user_id uuid, p_session_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.session SET revoked_at = now() WHERE id = p_session_id AND user_id = p_user_id AND revoked_at IS NULL;
END $$;

CREATE PROCEDURE api.session_revoke_by_hash(p_id_hash bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.session SET revoked_at = now() WHERE id_hash = p_id_hash AND revoked_at IS NULL;
END $$;

CREATE PROCEDURE api.session_mark_strong(p_id_hash bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.session SET last_strong_auth_at = now() WHERE id_hash = p_id_hash AND revoked_at IS NULL;
END $$;

CREATE PROCEDURE api.session_mfa_complete(p_id_hash bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.session SET mfa_pending = false, last_strong_auth_at = now()
   WHERE id_hash = p_id_hash AND revoked_at IS NULL;
END $$;

CREATE PROCEDURE api.session_set_workspace(p_id_hash bytea, p_user_id uuid, p_workspace_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.membership m WHERE m.user_id = p_user_id AND m.workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'not_a_member' USING ERRCODE = 'LF403';
  END IF;
  UPDATE core.session SET workspace_id = p_workspace_id WHERE id_hash = p_id_hash AND user_id = p_user_id;
END $$;

-- TOTP + recovery codes ------------------------------------------------------------------------------
CREATE PROCEDURE api.totp_begin(p_user_id uuid, p_secret bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM core.credential c WHERE c.user_id = p_user_id AND c.kind = 'totp' AND c.verified) THEN
    RAISE EXCEPTION 'totp_already_enabled' USING ERRCODE = 'LF409';
  END IF;
  DELETE FROM core.credential WHERE user_id = p_user_id AND kind = 'totp' AND NOT verified;
  INSERT INTO core.credential (user_id, kind, secret, verified, label) VALUES (p_user_id, 'totp', p_secret, false, 'Authenticator app');
END $$;

CREATE FUNCTION api.totp_get(p_user_id uuid)
RETURNS TABLE (secret bytea, verified boolean, last_step bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT c.secret, c.verified, c.last_step FROM core.credential c WHERE c.user_id = p_user_id AND c.kind = 'totp'
$$;

CREATE PROCEDURE api.totp_confirm(p_user_id uuid, p_step bigint, p_recovery_hashes bytea[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.credential SET verified = true, last_step = p_step, last_used_at = now()
   WHERE user_id = p_user_id AND kind = 'totp' AND NOT verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_pending_totp' USING ERRCODE = 'LF404'; END IF;
  DELETE FROM core.credential WHERE user_id = p_user_id AND kind = 'recovery_code';
  INSERT INTO core.credential (user_id, kind, secret, label)
  SELECT p_user_id, 'recovery_code', h, 'Recovery code' FROM unnest(p_recovery_hashes) AS h;
END $$;

-- Replay protection: a TOTP step can be used once.
CREATE FUNCTION api.totp_use_step(p_user_id uuid, p_step bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.credential SET last_step = p_step, last_used_at = now()
   WHERE user_id = p_user_id AND kind = 'totp' AND verified AND (last_step IS NULL OR last_step < p_step);
  RETURN FOUND;
END $$;

CREATE FUNCTION api.recovery_consume(p_user_id uuid, p_hash bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE core.credential SET used_at = now()
   WHERE user_id = p_user_id AND kind = 'recovery_code' AND secret = p_hash AND used_at IS NULL;
  RETURN FOUND;
END $$;

CREATE FUNCTION api.recovery_remaining(p_user_id uuid) RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT count(*)::int FROM core.credential WHERE user_id = p_user_id AND kind = 'recovery_code' AND used_at IS NULL
$$;

CREATE PROCEDURE api.totp_disable(p_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM core.credential WHERE user_id = p_user_id AND kind IN ('totp', 'recovery_code');
END $$;

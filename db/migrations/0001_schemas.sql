-- Schemas: `core` holds tables (invisible to the API role), `api` is the only interface the API can call.
CREATE SCHEMA core;
CREATE SCHEMA api;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA api TO app_api;

-- Routines are executable by PUBLIC by default; turn that off, then grant app_api on everything in `api`.
-- (Applies to routines created later by this migration role, so new migrations need no GRANT lines.)
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA api GRANT EXECUTE ON ROUTINES TO app_api;

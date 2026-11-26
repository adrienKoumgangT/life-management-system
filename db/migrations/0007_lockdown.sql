-- Belt and braces: the API role must never touch tables directly.
-- (It was never granted anything on `core`; this makes the intent explicit and survives mistakes.)
REVOKE ALL ON SCHEMA core FROM app_api;
REVOKE ALL ON ALL TABLES    IN SCHEMA core FROM app_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA core FROM app_api;
REVOKE ALL ON ALL ROUTINES  IN SCHEMA core FROM app_api;

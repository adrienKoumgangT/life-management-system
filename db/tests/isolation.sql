-- Run as app_api:  make db-test
-- Asserts the API role can call the interface but cannot read tables or core routines.
DO $$
DECLARE denied boolean;
BEGIN
  PERFORM api.health();

  denied := false;
  BEGIN PERFORM 1 FROM core.app_user; EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: app_api can read core.app_user'; END IF;

  denied := false;
  BEGIN PERFORM core.uuid_v7(); EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: app_api can call core routines'; END IF;

  RAISE NOTICE 'OK: app_api is limited to the api interface';
END $$;

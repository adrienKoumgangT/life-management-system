-- The deferred balance trigger fires at COMMIT, after the SECURITY DEFINER routine has returned,
-- so it runs as the API role. It must run with the owner's rights instead.
CREATE OR REPLACE FUNCTION finance.assert_balanced() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_tx uuid := CASE TG_OP WHEN 'DELETE' THEN OLD.transaction_id ELSE NEW.transaction_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM finance.posting p WHERE p.transaction_id = v_tx
             GROUP BY p.currency HAVING sum(p.amount_minor) <> 0) THEN
    RAISE EXCEPTION 'transaction is not balanced' USING ERRCODE = 'LF400';
  END IF;
  RETURN NULL;
END $$;
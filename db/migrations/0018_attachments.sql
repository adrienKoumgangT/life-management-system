-- M4 (part 2): receipts and invoices attached to transactions.
-- The bytes live in object storage (core.file, uploaded with the presigned-URL flow); this only links a ready file to a transaction.
-- Reading needs `finance:transaction:read`, attaching and detaching `finance:transaction:write`. Detaching keeps the file (see the Files page).

CREATE TABLE finance.transaction_file (
  transaction_id uuid NOT NULL REFERENCES finance.transaction(id) ON DELETE CASCADE,
  file_id        uuid NOT NULL REFERENCES core.file(id) ON DELETE CASCADE,
  workspace_id   uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  kind           text NOT NULL DEFAULT 'receipt' CHECK (kind IN ('receipt', 'invoice', 'other')),
  attached_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (transaction_id, file_id)
);
CREATE INDEX transaction_file_file_idx ON finance.transaction_file (file_id);

CREATE PROCEDURE api.transaction_file_attach(p_workspace_id uuid, p_transaction_id uuid, p_file_id uuid, p_kind text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF p_kind NOT IN ('receipt', 'invoice', 'other') THEN
    RAISE EXCEPTION 'invalid_attachment_kind' USING ERRCODE = 'LF400';
  END IF;
  PERFORM 1 FROM finance.transaction WHERE id = p_transaction_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM 1 FROM core.file WHERE id = p_file_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM 1 FROM core.file WHERE id = p_file_id AND workspace_id = p_workspace_id AND status = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_ready' USING ERRCODE = 'LF400'; END IF;
  INSERT INTO finance.transaction_file (transaction_id, file_id, workspace_id, kind)
  VALUES (p_transaction_id, p_file_id, p_workspace_id, p_kind)
  ON CONFLICT (transaction_id, file_id) DO UPDATE SET kind = EXCLUDED.kind;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.attachment_added', 'transaction', p_transaction_id,
                         jsonb_build_object('file_id', p_file_id, 'kind', p_kind));
END $$;

CREATE PROCEDURE api.transaction_file_detach(p_workspace_id uuid, p_transaction_id uuid, p_file_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM finance.transaction_file
   WHERE transaction_id = p_transaction_id AND file_id = p_file_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'attachment_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.attachment_removed', 'transaction', p_transaction_id,
                         jsonb_build_object('file_id', p_file_id));
END $$;

CREATE FUNCTION api.transaction_file_list(p_workspace_id uuid, p_transaction_id uuid)
RETURNS TABLE (file_id uuid, kind text, original_name text, mime_type text, size_bytes bigint, attached_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT f.id, tf.kind, f.original_name, f.mime_type, f.size_bytes, tf.attached_at
  FROM finance.transaction_file tf
  JOIN core.file f ON f.id = tf.file_id AND f.workspace_id = tf.workspace_id
  WHERE tf.workspace_id = p_workspace_id AND tf.transaction_id = p_transaction_id
  ORDER BY tf.attached_at
$$;

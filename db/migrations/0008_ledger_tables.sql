-- M2: ledger tables, contacts, tags, revisions, and the permissions for contacts.

-- Contacts: people or organisations you deal with (shared across modules, so they live in core) -----------
INSERT INTO core.role_permission (role, permission)
SELECT r, p FROM (VALUES ('owner'), ('admin'), ('member')) AS roles(r),
                 unnest(ARRAY['core:contact:read', 'core:contact:write']) AS p;
INSERT INTO core.role_permission (role, permission) VALUES
  ('viewer', 'core:contact:read'),
  ('accountant', 'core:contact:read');

CREATE TABLE core.contact (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  kind         text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'organization')),
  name         text NOT NULL CHECK (btrim(name) <> ''),
  email        text,
  phone        text,
  notes        text,
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX contact_name_uq ON core.contact (workspace_id, lower(name)) WHERE archived_at IS NULL;

-- Writes inside routines append their own audit event in the same transaction (fail-closed).
CREATE FUNCTION core.audit_ctx(p_ws uuid, p_ctx jsonb, p_action text, p_rtype text, p_rid uuid, p_meta jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  PERFORM api.audit_record(p_ws,
                           nullif(p_ctx->>'actor_user_id', '')::uuid,
                           nullif(p_ctx->>'actor_token_id', '')::uuid,
                           p_action, p_rtype, p_rid,
                           p_ctx->>'ip', p_ctx->>'request_id', p_meta);
END $$;

-- Finance ---------------------------------------------------------------------------------------------------
CREATE SCHEMA finance;

CREATE TABLE finance.account (
  id             uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id   uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  parent_id      uuid REFERENCES finance.account(id),
  name           text NOT NULL CHECK (btrim(name) <> '' AND name !~ ':'),
  full_path      text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('asset', 'liability', 'income', 'expense', 'equity')),
  currency       char(3),                          -- NULL = any currency
  institution    text,
  is_placeholder boolean NOT NULL DEFAULT false,   -- grouping only, never receives postings
  opened_on      date,
  closed_on      date,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, full_path)
);
CREATE INDEX account_parent_idx ON finance.account (parent_id);

CREATE TABLE finance.payee (
  id                 uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id       uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (btrim(name) <> ''),
  default_account_id uuid REFERENCES finance.account(id),
  contact_id         uuid REFERENCES core.contact(id),
  archived_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);

CREATE TABLE finance.transaction (
  id              uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id    uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  booking_date    date NOT NULL,
  description     text NOT NULL CHECK (btrim(description) <> ''),
  payee_id        uuid REFERENCES finance.payee(id),
  contact_id      uuid REFERENCES core.contact(id),   -- the person/organisation the money went to or came from
  status          text NOT NULL DEFAULT 'cleared' CHECK (status IN ('pending', 'cleared', 'reconciled', 'void')),
  source          text NOT NULL DEFAULT 'manual',
  notes           text,
  version         int NOT NULL DEFAULT 1,
  idempotency_key text,
  created_by      uuid REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  voided_at       timestamptz,
  void_reason     text
);
CREATE UNIQUE INDEX transaction_idem_uq ON finance.transaction (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX transaction_ws_date_idx ON finance.transaction (workspace_id, booking_date DESC, id DESC);
CREATE INDEX transaction_contact_idx ON finance.transaction (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX transaction_payee_idx   ON finance.transaction (payee_id)   WHERE payee_id IS NOT NULL;

-- Sign convention: debit positive, credit negative. A transaction's postings sum to zero per currency.
CREATE TABLE finance.posting (
  id             uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id   uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES finance.transaction(id) ON DELETE CASCADE,
  account_id     uuid NOT NULL REFERENCES finance.account(id),
  amount_minor   bigint NOT NULL CHECK (amount_minor <> 0),
  currency       char(3) NOT NULL,
  memo           text,
  position       int NOT NULL DEFAULT 0
);
CREATE INDEX posting_account_idx ON finance.posting (account_id, transaction_id);
CREATE INDEX posting_tx_idx ON finance.posting (transaction_id);

-- Last line of defence: even a buggy routine cannot commit an unbalanced transaction.
CREATE FUNCTION finance.assert_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_tx uuid := CASE TG_OP WHEN 'DELETE' THEN OLD.transaction_id ELSE NEW.transaction_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM finance.posting p WHERE p.transaction_id = v_tx
             GROUP BY p.currency HAVING sum(p.amount_minor) <> 0) THEN
    RAISE EXCEPTION 'transaction is not balanced' USING ERRCODE = 'LF400';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER posting_balanced AFTER INSERT OR UPDATE OR DELETE ON finance.posting
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance.assert_balanced();

CREATE TABLE finance.tag (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (name = lower(name)),
  UNIQUE (workspace_id, name)
);
CREATE TABLE finance.transaction_tag (
  transaction_id uuid NOT NULL REFERENCES finance.transaction(id) ON DELETE CASCADE,
  tag_id         uuid NOT NULL REFERENCES finance.tag(id),
  PRIMARY KEY (transaction_id, tag_id)
);

-- Immutable history: every edit or void first stores the previous state here.
CREATE TABLE finance.transaction_revision (
  id             bigserial PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES finance.transaction(id) ON DELETE CASCADE,
  version        int NOT NULL,
  snapshot       jsonb NOT NULL,
  changed_by     uuid,
  changed_at     timestamptz NOT NULL DEFAULT now(),
  reason         text,
  UNIQUE (transaction_id, version)
);

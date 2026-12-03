-- M3: statement import. Rows are staged first (review inbox) and only reach the ledger on commit.

CREATE TABLE finance.import_batch (
  id              uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id    uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES finance.account(id),   -- the statement's account (bank, card)
  file_id         uuid REFERENCES core.file(id),                  -- the original upload, kept for traceability
  filename        text,
  format          text NOT NULL CHECK (format IN ('csv', 'ofx', 'qif')),
  currency        char(3) NOT NULL,
  options         jsonb NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'committed', 'rolled_back', 'discarded')),
  warnings        jsonb NOT NULL DEFAULT '[]',
  created_by      uuid REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  committed_at    timestamptz,
  rolled_back_at  timestamptz,
  rollback_reason text
);
CREATE INDEX import_batch_ws_idx ON finance.import_batch (workspace_id, created_at DESC);

-- Transactions created by an import remember where they came from.
ALTER TABLE finance.transaction
  ADD COLUMN import_batch_id    uuid REFERENCES finance.import_batch(id),
  ADD COLUMN import_fingerprint text,   -- identity of the statement row; stops the same row being imported twice
  ADD COLUMN merchant_key       text;   -- cleaned description, used to suggest categories for similar rows
CREATE UNIQUE INDEX transaction_import_fp_uq ON finance.transaction (workspace_id, import_fingerprint)
  WHERE import_fingerprint IS NOT NULL AND status <> 'void';
CREATE INDEX transaction_merchant_idx ON finance.transaction (workspace_id, merchant_key) WHERE merchant_key IS NOT NULL;
CREATE INDEX transaction_batch_idx ON finance.transaction (import_batch_id) WHERE import_batch_id IS NOT NULL;

-- amount_minor uses the statement's point of view: positive = money into the account, negative = money out.
-- That is exactly the ledger sign of the posting on the statement account (asset or liability).
CREATE TABLE finance.staged_transaction (
  id                   uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  batch_id             uuid NOT NULL REFERENCES finance.import_batch(id) ON DELETE CASCADE,
  workspace_id         uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  row_no               int NOT NULL,
  booking_date         date NOT NULL,
  value_date           date,
  description          text NOT NULL,
  amount_minor         bigint NOT NULL CHECK (amount_minor <> 0),
  currency             char(3) NOT NULL,
  external_id          text,
  fingerprint          text NOT NULL,
  merchant_key         text NOT NULL DEFAULT '',
  raw                  jsonb NOT NULL DEFAULT '{}',
  dup_kind             text CHECK (dup_kind IN ('exact', 'possible')),   -- exact: already imported; possible: matches a manual entry
  match_transaction_id uuid REFERENCES finance.transaction(id),
  decision             text CHECK (decision IN ('create', 'link', 'skip')),
  proposal             jsonb NOT NULL DEFAULT '{}',   -- category_account_id, payee_id, contact_id, tags, description, source, rule_id
  prev_status          text,                          -- status of a linked entry before linking, restored on rollback
  transaction_id       uuid REFERENCES finance.transaction(id),
  UNIQUE (batch_id, row_no)
);
CREATE INDEX staged_fp_idx ON finance.staged_transaction (workspace_id, fingerprint);

CREATE TABLE finance.import_rule (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (btrim(name) <> ''),
  priority     int NOT NULL DEFAULT 100,           -- lower runs first, the first match wins
  active       boolean NOT NULL DEFAULT true,
  conditions   jsonb NOT NULL DEFAULT '{}',        -- account_id, contains[], contains_any[], regex, direction, amount_min_minor, amount_max_minor
  actions      jsonb NOT NULL DEFAULT '{}',        -- category_account_id, payee_id, contact_id, tags[], description
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

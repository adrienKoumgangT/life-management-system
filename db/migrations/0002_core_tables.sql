-- UUIDv7 (time-ordered) generated in the database.
CREATE FUNCTION core.uuid_v7() RETURNS uuid LANGUAGE sql VOLATILE AS $$
  SELECT encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid())
              placing substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
              FROM 1 FOR 6),
      52, 1), 53, 1), 'hex')::uuid
$$;

CREATE TABLE core.app_user (
  id            uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name  text NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','pending')),
  locale        text NOT NULL DEFAULT 'en',
  timezone      text NOT NULL DEFAULT 'Europe/Rome',
  failed_logins int  NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- secret: password => Argon2id PHC string (utf8 bytes); totp => AEAD ciphertext; recovery_code => sha256;
--         passkey   => (later) credential id / public key columns.
CREATE TABLE core.credential (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  user_id      uuid NOT NULL REFERENCES core.app_user(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('password','passkey','totp','recovery_code')),
  secret       bytea,
  public_key   bytea,
  label        text,
  verified     boolean NOT NULL DEFAULT true,
  last_step    bigint,
  used_at      timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX credential_one_password ON core.credential (user_id) WHERE kind = 'password';
CREATE UNIQUE INDEX credential_one_totp     ON core.credential (user_id) WHERE kind = 'totp';
CREATE UNIQUE INDEX credential_recovery_uq  ON core.credential (user_id, secret) WHERE kind = 'recovery_code';

CREATE TABLE core.role (
  name        text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE core.role_permission (
  role       text NOT NULL REFERENCES core.role(name),
  permission text NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE core.workspace (
  id            uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  name          text NOT NULL,
  base_currency char(3) NOT NULL DEFAULT 'EUR',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.membership (
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES core.app_user(id)  ON DELETE CASCADE,
  role         text NOT NULL REFERENCES core.role(name),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX membership_user_idx ON core.membership (user_id, created_at);

CREATE TABLE core.session (
  id                  uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  id_hash             bytea NOT NULL UNIQUE,            -- sha256 of the cookie value
  user_id             uuid NOT NULL REFERENCES core.app_user(id) ON DELETE CASCADE,
  workspace_id        uuid REFERENCES core.workspace(id) ON DELETE SET NULL,
  ip                  text,
  user_agent          text,
  mfa_pending         boolean NOT NULL DEFAULT false,   -- password ok, second factor outstanding
  last_strong_auth_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,             -- absolute expiry
  revoked_at          timestamptz
);
CREATE INDEX session_user_idx ON core.session (user_id);

CREATE TABLE core.resource_grant (
  workspace_id  uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  resource_type text NOT NULL,
  resource_id   uuid NOT NULL,
  user_id       uuid NOT NULL REFERENCES core.app_user(id) ON DELETE CASCADE,
  permission    text NOT NULL,
  PRIMARY KEY (resource_type, resource_id, user_id, permission)
);

CREATE TABLE core.api_token (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  user_id      uuid NOT NULL REFERENCES core.app_user(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES core.workspace(id) ON DELETE CASCADE,
  name         text NOT NULL,
  secret_hash  bytea NOT NULL,
  scopes       text[] NOT NULL,
  expires_at   timestamptz,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.audit_event (
  id             bigserial PRIMARY KEY,
  workspace_id   uuid,
  actor_user_id  uuid,
  actor_token_id uuid,
  action         text NOT NULL,
  resource_type  text,
  resource_id    uuid,
  ip             text,
  request_id     text,
  metadata       jsonb,
  prev_hash      bytea,
  hash           bytea NOT NULL,
  occurred_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_workspace_idx ON core.audit_event (workspace_id, id DESC);

CREATE FUNCTION core.audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_event is append-only'; END $$;
CREATE TRIGGER audit_event_immutable BEFORE UPDATE OR DELETE ON core.audit_event
  FOR EACH ROW EXECUTE FUNCTION core.audit_immutable();

CREATE TABLE core.outbox_event (
  id           bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL,
  topic        text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE TABLE core.job (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid,
  kind         text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'queued',
  attempts     int  NOT NULL DEFAULT 0,
  run_at       timestamptz NOT NULL DEFAULT now(),
  locked_at    timestamptz,
  last_error   text
);

CREATE TABLE core.file (
  id            uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id  uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  storage_key   text NOT NULL UNIQUE,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
  mime_type     text NOT NULL,
  size_bytes    bigint,
  sha256        bytea,
  original_name text,
  uploaded_by   uuid REFERENCES core.app_user(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  ready_at      timestamptz
);
CREATE INDEX file_workspace_idx ON core.file (workspace_id, created_at DESC);

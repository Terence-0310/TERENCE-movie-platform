-- ============================================================
-- TERENCE License Server — initial schema
-- ============================================================
-- Lives in its OWN database (LICENSE_DATABASE_URL), separate from the TERENCE
-- application database: a compromise of an app deployment must not expose or
-- alter license state, and the license DB can be backed up / restored alone.

CREATE TABLE licenses (
  id               TEXT PRIMARY KEY,
  name             TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  owner_email      TEXT        NOT NULL CHECK (length(owner_email) BETWEEN 3 AND 254),
  status           TEXT        NOT NULL CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','REVOKED','EXPIRED')),
  scopes           TEXT[]      NOT NULL DEFAULT '{}',
  quota_per_minute INTEGER     NOT NULL DEFAULT 60    CHECK (quota_per_minute BETWEEN 1 AND 100000),
  quota_per_day    INTEGER     NOT NULL DEFAULT 20000 CHECK (quota_per_day BETWEEN 1 AND 100000000),
  expires_at       TIMESTAMPTZ,
  notes            TEXT        CHECK (length(notes) <= 2000),
  status_reason    TEXT        CHECK (length(status_reason) <= 500),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at      TIMESTAMPTZ,
  approved_by      TEXT,
  suspended_at     TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ
);
CREATE INDEX licenses_status_idx ON licenses (status);
CREATE INDEX licenses_created_idx ON licenses (created_at DESC);

CREATE TABLE deployments (
  id            TEXT PRIMARY KEY,
  license_id    TEXT        NOT NULL REFERENCES licenses(id) ON DELETE RESTRICT,
  name          TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  domain        TEXT        CHECK (length(domain) <= 253),
  environment   TEXT        NOT NULL CHECK (environment IN ('production','staging','development','demo')),
  public_jwk    JSONB       NOT NULL,
  jkt           TEXT        NOT NULL UNIQUE,
  status        TEXT        NOT NULL CHECK (status IN ('PENDING','ACTIVE','REVOKED')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at  TIMESTAMPTZ,
  last_seen_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  revoke_reason TEXT        CHECK (length(revoke_reason) <= 500),
  -- Only the public key is ever stored.
  CONSTRAINT deployments_public_only CHECK (NOT (public_jwk ? 'd'))
);
CREATE INDEX deployments_license_idx ON deployments (license_id);
CREATE INDEX deployments_status_idx ON deployments (status);

-- Single-use nonces for challenge-response token issuance.
CREATE TABLE token_challenges (
  nonce         TEXT PRIMARY KEY,
  deployment_id TEXT        NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ
);
CREATE INDEX token_challenges_expires_idx ON token_challenges (expires_at);

-- Replay guard for service assertions (shared by every instance).
CREATE TABLE used_jtis (
  jti        TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX used_jtis_expires_idx ON used_jtis (expires_at);

CREATE TABLE audit_log (
  id            BIGSERIAL PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type    TEXT        NOT NULL CHECK (actor_type IN ('ADMIN','DEPLOYMENT','GATEWAY','SYSTEM','ANONYMOUS')),
  actor_id      TEXT,
  action        TEXT        NOT NULL,
  license_id    TEXT,
  deployment_id TEXT,
  result        TEXT        NOT NULL CHECK (result IN ('SUCCESS','DENIED','ERROR')),
  reason        TEXT,
  ip            TEXT,
  metadata      JSONB       NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX audit_log_license_idx ON audit_log (license_id, at DESC);
CREATE INDEX audit_log_result_idx ON audit_log (result, at DESC);

-- The audit trail is append-only: even the application's own DB user cannot
-- rewrite history. (A superuser can still drop the trigger — keep the DB
-- credentials for migrations separate from the runtime user, see docs.)
CREATE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();

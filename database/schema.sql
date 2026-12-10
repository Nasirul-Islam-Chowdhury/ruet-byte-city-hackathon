-- Night Watch schema. Every table is scoped by session_id: nights never share state.
-- Idempotent: safe to run on every start.

CREATE TABLE IF NOT EXISTS sessions (
  session_id      TEXT PRIMARY KEY,
  config          JSONB       NOT NULL,
  night_start     TEXT        NOT NULL,
  night_end       TEXT        NOT NULL,
  hold_capacity   INTEGER     NOT NULL,
  gap_timeout_ms  INTEGER     NOT NULL,
  next_seq        INTEGER     NOT NULL DEFAULT 2,   -- seq 1 (SESSION_START) is processed on creation
  ruleset_id      BIGINT,
  status          TEXT        NOT NULL DEFAULT 'OPEN',   -- OPEN | ENDED
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounts (
  session_id       TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  account_id       TEXT    NOT NULL,
  customer_id      TEXT    NOT NULL,
  opening_balance  BIGINT  NOT NULL,
  available        BIGINT  NOT NULL,
  frozen           BOOLEAN NOT NULL DEFAULT FALSE,
  frozen_at_seq    INTEGER,
  PRIMARY KEY (session_id, account_id)
);

-- One row per seq that took its turn: PENDING (buffered, waiting for its turn),
-- PROCESSED (answered; response stored for duplicates) or GIVEN_UP (lost slot).
-- Invalid (400) events are never inserted.
CREATE TABLE IF NOT EXISTS events (
  session_id   TEXT        NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq          INTEGER     NOT NULL,
  type         TEXT,
  payload      JSONB,
  payload_key  TEXT,                         -- canonical JSON of the full payload
  ts_epoch     BIGINT,
  status       TEXT        NOT NULL,         -- PENDING | PROCESSED | GIVEN_UP
  http_status  INTEGER,
  response     JSONB,
  arrived_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  processed_at TIMESTAMPTZ,
  PRIMARY KEY (session_id, seq)
);
CREATE INDEX IF NOT EXISTS events_status_idx ON events (session_id, status, seq);

CREATE TABLE IF NOT EXISTS rulesets (
  id          BIGSERIAL PRIMARY KEY,
  session_id  TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,              -- SESSION_START or RULES_UPDATE seq that brought it
  version     TEXT,
  source      JSONB   NOT NULL,              -- the English ruleset as received
  compiled    JSONB   NOT NULL,
  compile_ok  BOOLEAN NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS rulesets_session_idx ON rulesets (session_id, seq);

CREATE TABLE IF NOT EXISTS holds (
  session_id           TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq                  INTEGER NOT NULL,     -- the held money event
  account_id           TEXT    NOT NULL,
  receiver_account_id  TEXT,                 -- INTERNAL transfers only
  amount               BIGINT  NOT NULL,
  status               TEXT    NOT NULL,     -- OPEN | RELEASED | CAPTURED
  verdict              TEXT,
  verdict_seq          INTEGER,
  hour_key             TEXT    NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE IF NOT EXISTS hold_usage (
  session_id  TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  hour_key    TEXT    NOT NULL,              -- Dhaka 'YYYY-MM-DDTHH'
  used        INTEGER NOT NULL,
  PRIMARY KEY (session_id, hour_key)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id          BIGSERIAL PRIMARY KEY,
  session_id  TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  account_id  TEXT    NOT NULL,
  entry_type  TEXT    NOT NULL,              -- CREDIT | DEBIT | RESERVE | RELEASE | CAPTURE | INTERNAL_CREDIT
  debit       BIGINT  NOT NULL DEFAULT 0,
  credit      BIGINT  NOT NULL DEFAULT 0,
  reserved    BIGINT  NOT NULL DEFAULT 0,
  status      TEXT    NOT NULL DEFAULT 'POSTED',
  ts          TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_session_idx ON ledger_entries (session_id, account_id);

CREATE TABLE IF NOT EXISTS confirmed_fraud_payees (
  session_id        TEXT    NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  payee_account_id  TEXT    NOT NULL,
  source            TEXT    NOT NULL DEFAULT 'ANALYST_VERDICT',
  confirmed_seq     INTEGER NOT NULL,
  PRIMARY KEY (session_id, payee_account_id)
);

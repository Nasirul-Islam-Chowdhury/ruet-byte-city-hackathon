// Data access. Every function takes a pg client (inside a transaction) and is
// scoped by session_id. All SQL is parameterised.

// ---------------------------------------------------------------- sessions
export const sessionRepo = {
  async get(c, sessionId) {
    const r = await c.query('SELECT * FROM sessions WHERE session_id = $1', [sessionId]);
    return r.rows[0] || null;
  },
  async lockForUpdate(c, sessionId) {
    const r = await c.query('SELECT * FROM sessions WHERE session_id = $1 FOR NO KEY UPDATE', [sessionId]);
    return r.rows[0] || null;
  },
  async insert(c, ev) {
    const cfg = ev.config;
    await c.query(
      `INSERT INTO sessions (session_id, config, night_start, night_end, hold_capacity, gap_timeout_ms, next_seq)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [ev.session_id, cfg, cfg.night_start, cfg.night_end, cfg.hold_capacity_per_hour, cfg.gap_timeout_ms, ev.seq + 1],
    );
  },
  async update(c, sessionId, { nextSeq, rulesetId, status }) {
    await c.query(
      `UPDATE sessions SET next_seq = COALESCE($2, next_seq), ruleset_id = COALESCE($3, ruleset_id),
              status = COALESCE($4, status) WHERE session_id = $1`,
      [sessionId, nextSeq ?? null, rulesetId ?? null, status ?? null],
    );
  },
};

// ---------------------------------------------------------------- accounts
export const accountRepo = {
  async insertAll(c, sessionId, accounts) {
    for (const a of accounts) {
      await c.query(
        `INSERT INTO accounts (session_id, account_id, customer_id, opening_balance, available)
         VALUES ($1, $2, $3, $4, $4) ON CONFLICT DO NOTHING`,
        [sessionId, a.account_id, a.customer_id, a.balance],
      );
    }
  },
  async loadAll(c, sessionId) {
    const r = await c.query('SELECT account_id, available, frozen FROM accounts WHERE session_id = $1', [sessionId]);
    return new Map(r.rows.map((a) => [a.account_id, { available: a.available, frozen: a.frozen }]));
  },
  async save(c, sessionId, accountId, acct, seq) {
    await c.query(
      `UPDATE accounts SET available = $3, frozen = $4,
              frozen_at_seq = CASE WHEN $4 AND frozen_at_seq IS NULL THEN $5 ELSE frozen_at_seq END
       WHERE session_id = $1 AND account_id = $2`,
      [sessionId, accountId, acct.available, acct.frozen, seq],
    );
  },
};

// ------------------------------------------------------------------ events
export const eventRepo = {
  /** Insert a new delivery as PENDING. Returns true if inserted, false if the seq already has a row. */
  async insertPending(c, ev, key, tsEpoch) {
    const r = await c.query(
      `INSERT INTO events (session_id, seq, type, payload, payload_key, ts_epoch, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING') ON CONFLICT DO NOTHING RETURNING seq`,
      [ev.session_id, ev.seq, ev.type, ev, key, tsEpoch],
    );
    return r.rowCount === 1;
  },
  async insertProcessed(c, ev, key, tsEpoch, status, body) {
    await c.query(
      `INSERT INTO events (session_id, seq, type, payload, payload_key, ts_epoch, status, http_status, response, processed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'PROCESSED', $7, $8, clock_timestamp())`,
      [ev.session_id, ev.seq, ev.type, ev, key, tsEpoch, status, body],
    );
  },
  async get(c, sessionId, seq) {
    const r = await c.query(
      'SELECT seq, status, payload_key, http_status, response FROM events WHERE session_id = $1 AND seq = $2',
      [sessionId, seq],
    );
    return r.rows[0] || null;
  },
  async pending(c, sessionId) {
    const r = await c.query(
      `SELECT seq, payload, ts_epoch,
              EXTRACT(EPOCH FROM (clock_timestamp() - arrived_at)) * 1000 AS waited_ms
       FROM events WHERE session_id = $1 AND status = 'PENDING' ORDER BY seq`,
      [sessionId],
    );
    return r.rows;
  },
  async history(c, sessionId) {
    const r = await c.query(
      `SELECT seq, payload, ts_epoch FROM events
       WHERE session_id = $1 AND status = 'PROCESSED' AND payload IS NOT NULL ORDER BY seq`,
      [sessionId],
    );
    return r.rows;
  },
  async markProcessed(c, sessionId, seq, status, body) {
    await c.query(
      `UPDATE events SET status = 'PROCESSED', http_status = $3, response = $4, processed_at = clock_timestamp()
       WHERE session_id = $1 AND seq = $2`,
      [sessionId, seq, status, body],
    );
  },
  /** True if the seq was given up; false if a delivery for it exists after all. */
  async giveUp(c, sessionId, seq) {
    const r = await c.query(
      `INSERT INTO events (session_id, seq, status) VALUES ($1, $2, 'GIVEN_UP') ON CONFLICT DO NOTHING RETURNING seq`,
      [sessionId, seq],
    );
    return r.rowCount === 1;
  },
  /** Safety net: a PENDING row behind the cursor can never take its turn. */
  async expireBehind(c, sessionId, nextSeq) {
    const r = await c.query(
      `UPDATE events SET status = 'GIVEN_UP' WHERE session_id = $1 AND status = 'PENDING' AND seq < $2 RETURNING seq`,
      [sessionId, nextSeq],
    );
    return r.rows.map((x) => x.seq);
  },
};

// ---------------------------------------------------------------- rulesets
export const rulesetRepo = {
  async insert(c, sessionId, seq, source, compiled, ok) {
    if (ok) await c.query('UPDATE rulesets SET active = FALSE WHERE session_id = $1', [sessionId]);
    const r = await c.query(
      `INSERT INTO rulesets (session_id, seq, version, source, compiled, compile_ok, active)
       VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
      [sessionId, seq, source?.version ?? null, source, compiled, ok],
    );
    return r.rows[0].id;
  },
  async get(c, id) {
    const r = await c.query('SELECT compiled FROM rulesets WHERE id = $1', [id]);
    return r.rows[0]?.compiled || null;
  },
};

// ------------------------------------------------- ledger, holds, payees
export const ledgerRepo = {
  async entry(c, sessionId, seq, accountId, type, { debit = 0, credit = 0, reserved = 0 }, ts) {
    await c.query(
      `INSERT INTO ledger_entries (session_id, seq, account_id, entry_type, debit, credit, reserved, ts)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [sessionId, seq, accountId, type, debit, credit, reserved, ts],
    );
  },
  async openHold(c, sessionId, seq, accountId, receiver, amount, hourKey) {
    await c.query(
      `INSERT INTO holds (session_id, seq, account_id, receiver_account_id, amount, status, hour_key)
       VALUES ($1, $2, $3, $4, $5, 'OPEN', $6)`,
      [sessionId, seq, accountId, receiver, amount, hourKey],
    );
  },
  async getHold(c, sessionId, seq) {
    const r = await c.query('SELECT * FROM holds WHERE session_id = $1 AND seq = $2 FOR UPDATE', [sessionId, seq]);
    return r.rows[0] || null;
  },
  async resolveHold(c, sessionId, seq, status, verdict, verdictSeq) {
    await c.query(
      `UPDATE holds SET status = $3, verdict = $4, verdict_seq = $5
       WHERE session_id = $1 AND seq = $2 AND status = 'OPEN'`,
      [sessionId, seq, status, verdict, verdictSeq],
    );
  },
  async holdUsage(c, sessionId) {
    const r = await c.query('SELECT hour_key, used FROM hold_usage WHERE session_id = $1', [sessionId]);
    return new Map(r.rows.map((x) => [x.hour_key, x.used]));
  },
  async bumpHoldUsage(c, sessionId, hourKey) {
    await c.query(
      `INSERT INTO hold_usage (session_id, hour_key, used) VALUES ($1, $2, 1)
       ON CONFLICT (session_id, hour_key) DO UPDATE SET used = hold_usage.used + 1`,
      [sessionId, hourKey],
    );
  },
  async fraudPayees(c, sessionId) {
    const r = await c.query('SELECT payee_account_id FROM confirmed_fraud_payees WHERE session_id = $1', [sessionId]);
    return new Set(r.rows.map((x) => x.payee_account_id));
  },
  async addFraudPayee(c, sessionId, payee, seq) {
    await c.query(
      `INSERT INTO confirmed_fraud_payees (session_id, payee_account_id, confirmed_seq)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [sessionId, payee, seq],
    );
  },
};

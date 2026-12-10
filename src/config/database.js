import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { env } from './env.js';
import { logger } from './logger.js';

// BIGINT -> JS number (amounts are whole Taka, far below 2^53).
pg.types.setTypeParser(20, (v) => Number(v));

let pool = null;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: env.DATABASE_URL,
      max: env.DB_POOL_MAX,
      ssl: env.DB_SSL ? { rejectUnauthorized: false } : undefined,
      idleTimeoutMillis: 30000,
    });
    pool.on('error', (e) => logger.error({ err: e.message }, 'pg pool error'));
  }
  return pool;
}

export async function query(text, params) {
  return getPool().query(text, params);
}

/** Run fn(client) inside BEGIN/COMMIT; ROLLBACK on any error. */
export async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// The schema is applied in one transaction, so if its last table exists, all of it does.
const LAST_TABLE = 'public.confirmed_fraud_payees';
const schemaExists = async (q) => (await q.query('SELECT to_regclass($1) IS NOT NULL AS ok', [LAST_TABLE])).rows[0].ok;

export async function migrate() {
  // Fast path, no locks: new serverless instances start during bursts, and even
  // CREATE INDEX IF NOT EXISTS takes a table lock that can deadlock with live inserts.
  if (await schemaExists(getPool())) return;
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const sql = fs.readFileSync(path.join(dir, '..', '..', 'database', 'schema.sql'), 'utf8');
  // serialise concurrent first-time migrations from several instances
  await withTransaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727274)');
    if (await schemaExists(c)) return;
    await c.query(sql);
  });
}

let ready = null;
/** Memoised schema setup; every database request awaits it (retried, also within one call). */
export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (let attempt = 0; ; attempt += 1) {
        try { return await migrate(); } catch (e) {
          if (attempt >= 3) throw e;
          await new Promise((r) => { setTimeout(r, 50 * (attempt + 1)); });
        }
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export async function closePool() {
  if (pool) { await pool.end(); pool = null; }
}

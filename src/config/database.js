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

export async function migrate() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const sql = fs.readFileSync(path.join(dir, '..', '..', 'database', 'schema.sql'), 'utf8');
  // serialise concurrent migrations from several instances
  await withTransaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727274)');
    await c.query(sql);
  });
}

let ready = null;
/** Memoised schema setup; every database request awaits it (retried on failure). */
export function ensureSchema() {
  if (!ready) ready = migrate().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function closePool() {
  if (pool) { await pool.end(); pool = null; }
}

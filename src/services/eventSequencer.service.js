// Ordering, idempotency and the per-session "pump" (Problem Statement §6).
//
// Design (safe with several Node processes / instances on one database):
//  * A delivery is stored as a PENDING row in `events` (PK session_id+seq).
//    The PK makes duplicates and races impossible: a seq has exactly one row.
//  * The pump processes rows strictly in seq order starting at sessions.next_seq.
//    Only one pump per session runs at a time: pg_try_advisory_xact_lock on the
//    session id. Different sessions never block each other.
//  * A missing seq is waited for at most gap_timeout_ms, measured from the
//    arrival of the oldest buffered later event (database clock). Then a
//    GIVEN_UP row is written for it, so a late copy hits the PK and gets
//    409 STALE_SEQ.
//  * The HTTP request that delivered an event keeps running the pump and
//    polling its own row until it is PROCESSED, then returns the stored
//    response. Duplicates return the stored response verbatim.
import { ApiError, ERR } from '../constants/index.js';
import { getPool, withTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  accountRepo, eventRepo, ledgerRepo, rulesetRepo, sessionRepo,
} from '../repositories/index.js';
import { canonical, parseTs, sleep } from '../utils/index.js';
import { processEvent } from './eventProcessor.service.js';

const toHistoryItem = (payload, seq, tsEpoch) => ({ ...payload, seq, _t: Number(tsEpoch) });

// ---- in-process coordination (an optimisation; the database stays the authority)
// One pump loop per session per process; waiters are answered from `recent`
// as soon as the pump that processed their seq commits. Waiters still re-read
// the database every DB_CHECK_MS, which covers events processed by another
// instance. The night's in-memory state is reused only while sessions.next_seq
// and ruleset_id still match what this process last committed.
const localPumps = new Map();   // sessionId -> { promise, again }
const recent = new Map();       // "session|seq" -> [status, body] | 'STALE'
const nightCache = new Map();   // sessionId -> { nextSeq, rulesetId, night }
const DB_CHECK_MS = 150;
// seqs this process has received but not yet stored: never given up as lost
const inflight = new Map(); // sessionId -> Map(seq -> count)
const isInflight = (sessionId, seq) => (inflight.get(sessionId)?.get(seq) || 0) > 0;
function markInflight(sessionId, seq, d) {
  let m = inflight.get(sessionId);
  if (!m) { m = new Map(); inflight.set(sessionId, m); }
  const n = (m.get(seq) || 0) + d;
  if (n > 0) m.set(seq, n); else m.delete(seq);
  if (!m.size) inflight.delete(sessionId);
}
const rkey = (sessionId, seq) => `${sessionId}|${seq}`;
const remember = (k, v) => { recent.set(k, v); setTimeout(() => recent.delete(k), 15000).unref?.(); };

/** Store a (validated) delivery and wait for its answer. Returns [status, body]. */
export async function submit(ev, deadline) {
  const key = canonical(ev);
  const tsEpoch = parseTs(ev.ts).epoch;
  let inserted;
  markInflight(ev.session_id, ev.seq, 1);
  try {
  for (let attempt = 0; ; attempt += 1) {
    try {
      inserted = await withTransaction((c) => eventRepo.insertPending(c, ev, key, tsEpoch));
      break;
    } catch (e) {
      // deadlock / serialization failure: the transaction rolled back completely, so retry
      if (attempt >= 3 || !['40P01', '40001'].includes(e.code)) throw e;
    }
  }
  } finally {
    markInflight(ev.session_id, ev.seq, -1);
  }
  if (!inserted) {
    const row = await eventRepo.get(getPool(), ev.session_id, ev.seq);
    if (!row || row.status === 'GIVEN_UP') throw new ApiError(ERR.STALE_SEQ);
    if (row.payload_key !== key) throw new ApiError(ERR.PAYLOAD_MISMATCH);
    if (row.status === 'PROCESSED') return [row.http_status, row.response];
  }
  return waitForTurn(ev.session_id, ev.seq, deadline);
}

async function waitForTurn(sessionId, seq, deadline) {
  const k = rkey(sessionId, seq);
  let lastDb = Date.now();
  for (;;) {
    await pumpLocal(sessionId);
    const hit = recent.get(k);
    if (hit === 'STALE') throw new ApiError(ERR.STALE_SEQ);
    if (hit) return hit;
    if (Date.now() - lastDb >= DB_CHECK_MS) {
      lastDb = Date.now();
      const row = await eventRepo.get(getPool(), sessionId, seq);
      if (row && row.status === 'PROCESSED') return [row.http_status, row.response];
      if (row && row.status === 'GIVEN_UP') throw new ApiError(ERR.STALE_SEQ);
    }
    if (Date.now() > deadline) throw new Error(`deadline exceeded waiting for ${sessionId}#${seq}`);
    await sleep(env.POLL_MS);
  }
}

/** Run (or join) this process's pump for the session; re-runs if asked while running. */
function pumpLocal(sessionId) {
  const cur = localPumps.get(sessionId);
  if (cur) { cur.again = true; return cur.promise; }
  const st = { again: false };
  st.promise = (async () => {
    do { st.again = false; await pump(sessionId); } while (st.again);
  })().finally(() => localPumps.delete(sessionId));
  localPumps.set(sessionId, st);
  return st.promise;
}

/** Process every event whose turn has come. Returns quietly if another pump holds the lock. */
export async function pump(sessionId) {
  const done = [];
  let committed = null;
  try {
    await withTransaction(async (c) => {
      const got = await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1, 7)) AS ok', [sessionId]);
      if (!got.rows[0].ok) return;
      const s = await sessionRepo.lockForUpdate(c, sessionId);
      if (!s) return;
      const pending = await eventRepo.pending(c, sessionId);
      if (!pending.length) return;
      let nextSeq = s.next_seq;
      if (pending.some((p) => p.seq < nextSeq)) {
        for (const q of await eventRepo.expireBehind(c, sessionId, nextSeq)) done.push([q, 'STALE']);
      }
      const bySeq = new Map(pending.filter((p) => p.seq >= nextSeq).map((p) => [p.seq, p]));
      let night = null; // loaded lazily: only when something is processed
      const cached = nightCache.get(sessionId);
      const getNight = async () => {
        if (night) return night;
        if (cached && cached.nextSeq === s.next_seq && cached.rulesetId === s.ruleset_id) {
          nightCache.delete(sessionId); // re-added only after a successful commit
          night = cached.night;
          night.c = c;
        } else {
          nightCache.delete(sessionId);
          night = await loadNight(c, s);
        }
        return night;
      };
      for (;;) {
        const p = bySeq.get(nextSeq);
        if (p) {
          bySeq.delete(nextSeq);
          await getNight();
          const ev = toHistoryItem(p.payload, p.seq, p.ts_epoch);
          // A savepoint isolates an unexpected failure to this one event: its
          // partial effects roll back, it is answered 500, and the night goes on.
          await c.query('SAVEPOINT ev');
          let status; let body;
          try {
            [status, body] = await processEvent(night, ev);
            await c.query('RELEASE SAVEPOINT ev');
          } catch (err) {
            logger.error({ session: sessionId, seq: nextSeq, err: err.message }, 'event processing failed');
            await c.query('ROLLBACK TO SAVEPOINT ev');
            [status, body] = [500, { error: 'INTERNAL_ERROR' }];
            night = await loadNight(c, { ...s, ruleset_id: night.rulesetId });
          }
          await eventRepo.markProcessed(c, sessionId, nextSeq, status, body);
          night.history.push(ev);
          if (ev.type === 'SESSION_END') await sessionRepo.update(c, sessionId, { status: 'ENDED' });
          done.push([nextSeq, [status, body]]);
          nextSeq += 1;
          continue;
        }
        if (!bySeq.size) break;
        // A gap at nextSeq: give it up once the oldest waiting event has waited gap_timeout_ms.
        const oldestWait = Math.max(...[...bySeq.values()].map((x) => Number(x.waited_ms)));
        if (oldestWait < s.gap_timeout_ms || isInflight(sessionId, nextSeq)) break;
        // A delivery for nextSeq may be committing right now: then it is not lost,
        // and the next pass processes it.
        if (!await eventRepo.giveUp(c, sessionId, nextSeq)) break;
        logger.info({ session: sessionId, seq: nextSeq }, 'gap timeout: gave up seq');
        done.push([nextSeq, 'STALE']);
        nextSeq += 1;
      }
      await sessionRepo.update(c, sessionId, { nextSeq, rulesetId: night?.rulesetId });
      if (night) committed = { nextSeq, rulesetId: night.rulesetId, night };
    });
    // only after COMMIT: publish answers and keep the night warm
    for (const [seq, v] of done) remember(rkey(sessionId, seq), v);
    if (committed) { committed.night.c = null; nightCache.set(sessionId, committed); }
  } catch (e) {
    nightCache.delete(sessionId);
    logger.error({ session: sessionId, err: e.message }, 'pump failed (rolled back)');
  }
}

async function loadNight(c, s) {
  // one pg client runs one query at a time: load sequentially
  const accounts = await accountRepo.loadAll(c, s.session_id);
  const rows = await eventRepo.history(c, s.session_id);
  const fraudPayees = await ledgerRepo.fraudPayees(c, s.session_id);
  const holdUsage = await ledgerRepo.holdUsage(c, s.session_id);
  const ruleset = s.ruleset_id ? await rulesetRepo.get(c, s.ruleset_id) : null;
  return {
    sessionId: s.session_id,
    c,
    accounts,
    history: rows.map((r) => toHistoryItem(r.payload, r.seq, r.ts_epoch)),
    fraudPayees,
    holdUsage,
    holdCap: s.hold_capacity,
    ruleset,
    rulesetId: s.ruleset_id,
  };
}

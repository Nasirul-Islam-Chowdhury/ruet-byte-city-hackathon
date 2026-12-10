// SESSION_START and session lookup.
import { ack, ERR } from '../constants/index.js';
import { withTransaction } from '../config/database.js';
import { logger } from '../config/logger.js';
import { CompileError } from '../engine/compileError.js';
import { compileRuleset, defaultOnly } from '../engine/ruleCompiler.js';
import {
  accountRepo, eventRepo, rulesetRepo, sessionRepo,
} from '../repositories/index.js';
import { canonical, parseTs } from '../utils/index.js';

// config never changes within a night, so a per-process cache is safe
const configCache = new Map();

export async function getSessionConfig(sessionId) {
  if (configCache.has(sessionId)) return configCache.get(sessionId);
  const s = await withTransaction((c) => sessionRepo.get(c, sessionId));
  if (!s) return null;
  const info = { accounts: new Set(s.config.accounts.map((a) => a.account_id)) };
  configCache.set(sessionId, info);
  return info;
}

/**
 * Create the night from a valid SESSION_START. Returns [status, body], or null
 * if the session already exists (the caller then treats it as a duplicate).
 * Compilation failure -> 422, but the night still exists with its accounts
 * and a rule-less ruleset that answers with its default (Rule Language §1.8).
 */
export async function startSession(ev) {
  return withTransaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [ev.session_id]);
    if (await sessionRepo.get(c, ev.session_id)) return null;
    await sessionRepo.insert(c, ev);
    await accountRepo.insertAll(c, ev.session_id, ev.config.accounts);

    let result = [200, ack()];
    let compiled; let ok = true;
    try {
      compiled = compileRuleset(ev.config.rules);
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;
      logger.warn({ session: ev.session_id, err: e.message }, 'SESSION_START compilation failed');
      compiled = defaultOnly(ev.config.rules);
      ok = false;
      result = [ERR.COMPILATION_FAILED[0], { error: ERR.COMPILATION_FAILED[1] }];
    }
    // even a failed compile installs the default-only ruleset as the live one
    const id = await rulesetRepo.insert(c, ev.session_id, ev.seq, ev.config.rules, compiled, true);
    if (!ok) await c.query('UPDATE rulesets SET compile_ok = FALSE WHERE id = $1', [id]);
    await sessionRepo.update(c, ev.session_id, { rulesetId: id });
    await eventRepo.insertProcessed(c, ev, canonical(ev), parseTs(ev.ts).epoch, result[0], result[1]);
    return result;
  });
}

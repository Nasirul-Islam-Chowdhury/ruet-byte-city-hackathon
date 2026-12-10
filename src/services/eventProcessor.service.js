// Processes ONE event whose turn has come (Problem Statement §10).
// Runs inside the session's pump transaction, so every balance change, hold,
// freeze and the stored response commit together or not at all.
import {
  ack, ERR, MONEY_IN, MONEY_OUT, SYSTEM_REASONS,
} from '../constants/index.js';
import { CompileError } from '../engine/compileError.js';
import { compileRuleset } from '../engine/ruleCompiler.js';
import { FactCache } from '../engine/factResolver.js';
import { runRuleset } from '../engine/ruleEngine.js';
import { accountRepo, ledgerRepo, rulesetRepo } from '../repositories/index.js';
import { logger } from '../config/logger.js';

/**
 * night: { sessionId, c (pg client), accounts: Map, history: [], fraudPayees: Set,
 *          holdUsage: Map, holdCap, ruleset, rulesetId }
 * ev: payload plus _t (epoch seconds)
 * Returns [httpStatus, body].
 */
export async function processEvent(night, ev) {
  switch (ev.type) {
    case 'RULES_UPDATE': return rulesUpdate(night, ev);
    case 'ANALYST_VERDICT': await analystVerdict(night, ev); return [200, ack()];
    default: break;
  }
  if (MONEY_IN.has(ev.type)) return [200, await moneyIn(night, ev)];
  if (MONEY_OUT.has(ev.type)) return [200, await moneyOut(night, ev)];
  return [200, ack()]; // LOGIN, SIM_SWAP, ..., SESSION_END: history only
}

// ------------------------------------------------------------ rulesets ---
async function rulesUpdate(night, ev) {
  try {
    const compiled = compileRuleset(ev.rules);
    night.rulesetId = await rulesetRepo.insert(night.c, night.sessionId, ev.seq, ev.rules, compiled, true);
    night.ruleset = compiled;
    return [200, ack()];
  } catch (e) {
    if (!(e instanceof CompileError)) throw e;
    // Rule Language §1.8: 422, the previous ruleset stays in force.
    logger.warn({ session: night.sessionId, seq: ev.seq, err: e.message }, 'RULES_UPDATE compilation failed');
    await rulesetRepo.insert(night.c, night.sessionId, ev.seq, ev.rules, { error: e.message }, false);
    return [ERR.COMPILATION_FAILED[0], { error: ERR.COMPILATION_FAILED[1] }];
  }
}

// -------------------------------------------------------------- verdict --
async function analystVerdict(night, ev) {
  const { c, sessionId } = night;
  // Only an earlier event that we actually processed can be affected.
  const target = ev.ref_seq < ev.seq ? night.history.find((h) => h.seq === ev.ref_seq) : null;
  if (!target) return;

  const hold = await ledgerRepo.getHold(c, sessionId, ev.ref_seq);
  if (hold && hold.status === 'OPEN') {
    if (ev.verdict === 'FRAUD') {
      const a = night.accounts.get(hold.account_id);
      a.available += hold.amount; // released back to the sender
      await accountRepo.save(c, sessionId, hold.account_id, a, ev.seq);
      await ledgerRepo.entry(c, sessionId, ev.seq, hold.account_id, 'RELEASE', { credit: hold.amount, reserved: -hold.amount }, ev.ts);
      await ledgerRepo.resolveHold(c, sessionId, ev.ref_seq, 'RELEASED', 'FRAUD', ev.seq);
    } else {
      // LEGIT: the reservation becomes the final debit (available already reduced)
      await ledgerRepo.entry(c, sessionId, ev.seq, hold.account_id, 'CAPTURE', { debit: hold.amount, reserved: -hold.amount }, ev.ts);
      if (hold.receiver_account_id) {
        const r = night.accounts.get(hold.receiver_account_id);
        r.available += hold.amount;
        await accountRepo.save(c, sessionId, hold.receiver_account_id, r, ev.seq);
        await ledgerRepo.entry(c, sessionId, ev.seq, hold.receiver_account_id, 'INTERNAL_CREDIT', { credit: hold.amount }, ev.ts);
      }
      await ledgerRepo.resolveHold(c, sessionId, ev.ref_seq, 'CAPTURED', 'LEGIT', ev.seq);
    }
  }
  // FRAUD on a transfer confirms its payee, whatever we decided about it.
  if (ev.verdict === 'FRAUD' && target.type === 'TRANSFER') {
    const payee = target.counterparty?.account_id;
    if (payee && !night.fraudPayees.has(payee)) {
      night.fraudPayees.add(payee);
      await ledgerRepo.addFraudPayee(c, sessionId, payee, ev.seq);
    }
  }
}

// ------------------------------------------------------------ money in ---
async function moneyIn(night, ev) {
  const a = night.accounts.get(ev.account_id);
  a.available += ev.amount; // always credited, even into a frozen account
  await accountRepo.save(night.c, night.sessionId, ev.account_id, a, ev.seq);
  await ledgerRepo.entry(night.c, night.sessionId, ev.seq, ev.account_id, 'CREDIT', { credit: ev.amount }, ev.ts);
  return {
    decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [],
    balance_after: a.available, facts: {},
    explanation: `Money coming in (${ev.type}) is always credited: +${ev.amount} Taka to ${ev.account_id}.`,
  };
}

// ----------------------------------------------------------- money out ---
async function moneyOut(night, ev) {
  const { c, sessionId } = night;
  const acct = night.accounts.get(ev.account_id);
  const amount = ev.amount;
  const simple = (code, why) => ({
    decision: 'DECLINE', reason_codes: [code], matched_rules: [], actions: [],
    balance_after: acct.available, facts: {}, explanation: why,
  });

  // step 2: frozen
  if (acct.frozen) return simple(SYSTEM_REASONS.FROZEN, `Account ${ev.account_id} is frozen; money-out events are declined.`);
  // step 3: funds
  if (acct.available < amount) {
    return simple(SYSTEM_REASONS.FUNDS, `Available balance ${acct.available} Taka is lower than the amount ${amount} Taka.`);
  }

  // step 4: rule engine
  const facts = new FactCache(ev, night.history, { available: acct.available, fraudPayees: night.fraudPayees });
  const out = runRuleset(night.ruleset, facts);
  let { decision, reasonCodes } = out;

  // step 5: analyst capacity for the Dhaka clock hour in which the event happened
  const hourKey = ev.ts.slice(0, 13);
  if (decision === 'HOLD') {
    const used = night.holdUsage.get(hourKey) || 0;
    if (used >= night.holdCap) {
      decision = 'APPROVE';
      reasonCodes = [SYSTEM_REASONS.CAPACITY];
    } else {
      night.holdUsage.set(hourKey, used + 1);
      await ledgerRepo.bumpHoldUsage(c, sessionId, hourKey);
    }
  }

  // step 6: freeze
  let actions = [];
  if (decision === 'DECLINE' && out.freeze) {
    actions = [{ type: 'FREEZE', account_id: ev.account_id }];
    acct.frozen = true;
  }

  // step 7: money effect
  const receiver = ev.type === 'TRANSFER' && ev.rail === 'INTERNAL' ? ev.counterparty.account_id : null;
  if (decision === 'APPROVE') {
    acct.available -= amount;
    await ledgerRepo.entry(c, sessionId, ev.seq, ev.account_id, 'DEBIT', { debit: amount }, ev.ts);
    if (receiver) {
      const r = night.accounts.get(receiver);
      r.available += amount;
      await accountRepo.save(c, sessionId, receiver, r, ev.seq);
      await ledgerRepo.entry(c, sessionId, ev.seq, receiver, 'INTERNAL_CREDIT', { credit: amount }, ev.ts);
    }
  } else if (decision === 'HOLD') {
    acct.available -= amount;
    await ledgerRepo.openHold(c, sessionId, ev.seq, ev.account_id, receiver, amount, hourKey);
    await ledgerRepo.entry(c, sessionId, ev.seq, ev.account_id, 'RESERVE', { reserved: amount }, ev.ts);
  }
  await accountRepo.save(c, sessionId, ev.account_id, acct, ev.seq);

  return {
    decision, reason_codes: reasonCodes, matched_rules: out.matched, actions,
    balance_after: acct.available, facts: out.facts,
    explanation: explain(decision, reasonCodes, out, night.ruleset, actions),
  };
}

function explain(decision, reasons, out, ruleset, actions) {
  const head = reasons[0] === SYSTEM_REASONS.CAPACITY
    ? `Rules ${out.matched.join(', ')} asked for HOLD, but this hour's analyst capacity is used up, so it is approved.`
    : out.matched.length
      ? `Matched ${out.matched.join(', ')} (ruleset ${ruleset.version}); final decision ${decision}.`
      : `No rule matched; the ruleset default ${decision} applies.`;
  const facts = Object.entries(out.facts).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
  return `${head} Reasons: ${reasons.join(', ')}. Facts: ${facts || 'none'}.${actions.length ? ' The account is frozen.' : ''}`;
}

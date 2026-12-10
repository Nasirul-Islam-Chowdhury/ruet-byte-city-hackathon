// Runs a compiled ruleset against one event (Rule Language §1.2).
import { SEVERITY } from '../constants/index.js';
import { isKnownFact } from './keywordRegistry.js';
import { evaluate, factsRead } from './ruleEvaluator.js';

/**
 * ruleset: { version, default: {decision, reason}, rules: [{id, priority, enabled, when, then, stop}] }
 * Returns { decision, reasonCodes, matched, freeze, facts }.
 *
 * Combination of several matched rules (the PDFs do not spell it out):
 *  - final decision = most severe matched decision (DECLINE > HOLD > APPROVE);
 *    Problem Statement §10.2 step 6 ("any matched DECLINE rule") implies this.
 *  - reason_codes = reasons of the matched rules in evaluation order, no
 *    duplicates, NONE dropped unless it is the only one.
 * Verify both against Night_Watch_Night_0.json (scripts/run-night0.js).
 */
export function runRuleset(ruleset, facts) {
  const rules = ruleset.rules
    .filter((r) => r.enabled)
    .sort((a, b) => (a.priority - b.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const matched = [];
  for (const r of rules) {
    if (evaluate(r.when, facts)) {
      matched.push(r);
      if (r.stop) break;
    }
  }

  // Facts every enabled rule reads (not only matched/evaluated ones); no event.* echo.
  const factValues = {};
  for (const r of rules) {
    for (const name of factsRead(r.when)) {
      if (name.startsWith('event.') || !isKnownFact(name) || name in factValues) continue;
      factValues[name] = facts.get(name);
    }
  }

  if (matched.length === 0) {
    return {
      decision: ruleset.default.decision,
      reasonCodes: [ruleset.default.reason || 'NONE'],
      matched: [], freeze: false, facts: factValues,
    };
  }
  let decision = 'APPROVE';
  for (const r of matched) if (SEVERITY[r.then.decision] > SEVERITY[decision]) decision = r.then.decision;
  const reasons = [];
  for (const r of matched) if (r.then.reason !== 'NONE' && !reasons.includes(r.then.reason)) reasons.push(r.then.reason);
  return {
    decision,
    reasonCodes: reasons.length ? reasons : ['NONE'],
    matched: matched.map((r) => r.id),
    freeze: matched.some((r) => r.then.decision === 'DECLINE' && r.then.freeze),
    facts: factValues,
  };
}

// Ruleset compiler: English ruleset -> executable compiled ruleset.
// Deterministic and local. A ruleset compiles only if every enabled rule does
// (Rule Language §1.8: otherwise 422 and the previous ruleset stays in force).
// Disabled rules are skipped completely, so they are not compiled.
import { CompileError } from './compileError.js';
import { parseRuleText } from './ruleParser.js';

const cache = new Map(); // text -> compiled {when, then, stop}; texts recur across nights

export function compileText(text) {
  if (cache.has(text)) return cache.get(text);
  const compiled = parseRuleText(text);
  cache.set(text, compiled);
  return compiled;
}

/** Returns the compiled ruleset or throws CompileError. */
export function compileRuleset(rs) {
  if (!rs || !Array.isArray(rs.rules) || !rs.default) throw new CompileError('malformed ruleset');
  const rules = rs.rules.map((r) => {
    const base = { id: r.id, priority: r.priority, enabled: r.enabled === true };
    if (!base.enabled) return { ...base, when: { all: [] }, then: null, stop: false };
    try {
      return { ...base, ...compileText(r.text) };
    } catch (e) {
      throw new CompileError(`rule ${r.id}: ${e.message}`);
    }
  });
  return {
    version: rs.version ?? null,
    default: { decision: rs.default.decision, reason: rs.default.reason ?? 'NONE' },
    rules,
  };
}

/** The "no rules" ruleset used after a failed SESSION_START. */
export const defaultOnly = (rs) => ({
  version: rs?.version ?? null,
  default: { decision: rs?.default?.decision ?? 'APPROVE', reason: rs?.default?.reason ?? 'NONE' },
  rules: [],
});

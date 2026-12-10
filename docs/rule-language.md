# Rule language: how the compiler reads English

Entry points: `compileRuleset(ruleset)` (`src/engine/ruleCompiler.js`) → `parseRuleText(text)` (`ruleParser.js`) → `parseLeaf` (`leafParser.js`). Deterministic, local, no network.

## Output shape
```json
{ "when": <condition>, "then": { "decision": "HOLD", "reason": "ACCOUNT_TAKEOVER", "freeze": false }, "stop": false }
```
Condition = `{all:[…]}` | `{any:[…]}` | `{not: …}` | `{fact, op, value}` with ops `eq neq gt gte lt lte in not_in contains_any is_missing`.

## Steps
1. Quoted strings → placeholders (exact text kept, case and Unicode untouched).
2. Text lower-cased. Outcome read with fixed patterns. There must be exactly one decision (approve/hold/decline) and exactly one reason ("as an account takeover", "as mule activity", "as a social engineering scam", "as card testing", "as a dormant reactivation", "with no fraud reason"). Freeze is optional. Exactly one of stop ("don't check any further rules") or continue ("keep checking the rest") must be said.
3. The condition is taken after `if / when / whenever / in case / provided that`, or before the outcome ("… when three things come together: …").
4. Parentheses, kind lists ("transfers, MFS cash-outs, card payments or bill payments"), boundaries ("X or more"), value lists, `is missing or null`, "this one included" are protected as tokens.
5. A recursive-descent parser builds all/any/not from: `and`, `or`, `both … and`, `either … or`, `all of these:`, `any (one) of these:`, `it is not the case that`. Mixing bare `and`/`or` at one level fails (ambiguous).
6. Each leaf maps to a fact **by meaning**. History measures are matched on (kind, event types, shared key, window, inclusion, filter, field) against the registry. A measure the table does not define becomes `undefined.*`, which always reads missing. Built-ins and event fields are matched by their nouns.
7. Any unreadable piece → `CompileError` → `422 COMPILATION_FAILED` for the whole ruleset. Disabled rules are not compiled.

## Verified examples (tests/engine.test.js)
Both official wordings of R-ATO-02 and R-ATO-03 compile to exactly the JSON in Rule Language §1.7, plus 15 further phrasings (lists, contains_any with Bangla, not-both, empty groups, age bands, rails, unknown windows → `undefined.*`).

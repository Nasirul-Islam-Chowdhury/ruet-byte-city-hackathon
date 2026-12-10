# Requirements checklist

Status: ✅ implemented and covered by a passing test · 🟡 implemented, not directly tested · ⬜ not verified

| area (weight) | requirement | status | where |
|---|---|---|---|
| API | `GET /health` 200 `{"status":"ok"}` | ✅ | app.js, sequencing.test |
| Validation (7) | MALFORMED_JSON, MISSING_FIELD (absent/null), INVALID_FIELD, UNKNOWN_TYPE, UNKNOWN_SESSION, UNKNOWN_ACCOUNT (incl. INTERNAL payee) | ✅ | event.validator.js, sequencing.test |
| Validation | invalid event does not take its seq turn | ✅ | sequencing.test |
| Rule engine (14) | priority, id tie-break, disabled skipped, stop only on match, default | ✅ | ruleEngine.js, engine.test |
| Rule engine | strict operator semantics, missing → false except is_missing, empty lists/groups | ✅ | ruleEvaluator.js, engine.test |
| Rule engine | 422 COMPILATION_FAILED on SESSION_START (night exists, default only) and RULES_UPDATE (old ruleset stays) | ✅ | integration.test |
| Rule engine | official examples compile exactly | ✅ | engine.test |
| Facts & features (18) | all table features, inclusive windows, current-event inclusion | ✅ (sample) | featureCalculator.js, engine.test |
| Facts | facts of all enabled rules reported, missing → null, event.* excluded | ✅ | ruleEngine.js, engine/integration tests |
| Consequences (12) | HOLD reserves, capacity per Dhaka hour → APPROVE HOLD_CAPACITY_EXCEEDED | ✅ | integration.test |
| Consequences | DECLINE + freeze rule → FREEZE action, frozen → ACCOUNT_FROZEN | ✅ | integration.test |
| Consequences | FRAUD releases hold, LEGIT captures (+INTERNAL credit), FRAUD transfer → confirmed payee | ✅ | integration.test |
| Ledger (10) | integer Taka, money-in always credited, INTERNAL credit, insufficient funds | ✅ | eventProcessor, integration/sequencing tests |
| OOO (12) | strict seq order, gap timeout give-up, late copy STALE_SEQ | ✅ | sequencing.test |
| Idempotency (9) | duplicate → same answer, mismatch → 409 | ✅ | integration.test, sequencing.test |
| Concurrency (12) | rush on one account never overdraws; duplicates in flight | ✅ | sequencing.test, scripts/test-load.js |
| Isolation (6) | same account ids in two nights | ✅ | sequencing.test |
| Durability | correct after restart | ✅ (manual) | verified by restarting the server mid-night |
| Night 0 | replay matches official answers | ✅ 7/7 | tests/night0.test.js, scripts/run-night0.js |
| Deploy | Render blueprint | ⬜ | render.yaml (not deployed from here) |

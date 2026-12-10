# Final audit (10 Dec 2026)

## Verified here
- `npm test`: **40/40 passing (incl. official Night 0 replay: 7/7 exact)** on a real PostgreSQL 16.
- Load (`scripts/test-load.js`, 8 nights × 40 concurrent debits of 1000 on a 10000 balance): steady-state runs gave 0 errors and exactly 10 approvals per night, p95 ≈ 1.5–2.2 s for the whole burst.
- Restart: a night started on one process continued correctly on a fresh process (balance, history features, stored duplicate answer).

## Bugs found and fixed during the audit
1. Requests arriving before the schema migration finished failed → `/decide` awaits a memoised `ensureSchema()`.
2. Deadlock between event INSERT (FK key-share on `sessions`) and the pump's `FOR UPDATE` → `FOR NO KEY UPDATE` plus a retry on 40P01/40001.
3. Give-up race: a delivery committing while its seq was given up was skipped forever and the pump looped → advance only if the GIVEN_UP row was really inserted, plus a guard that expires PENDING rows behind the cursor.
4. Heavy DB polling made bursts slow (p50 8.6 s) → one pump loop per session per process, answers published after commit, DB re-check every 150 ms.

5. Live on Vercel, new serverless instances re-ran the schema script during bursts; `CREATE INDEX IF NOT EXISTS` locks deadlocked with inserts (one 500 in 60 requests) → schema setup now skips all DDL once the schema exists, and retries. After the fix: 3 live bursts × 100 requests, 0 errors.

## Open risks (in order)
1. Night 0 replays 7/7 exactly, but it has only one money event; hidden nights test far more.
2. **Compiler coverage** for unseen phrasings: unreadable rules give 422 (safe, but that ruleset is lost for the night).
3. **Multi-match reason combination** is an assumption (most severe decision, reasons in order, de-duplicated).
4. **Hosting**: free Render instances sleep, so use an always-on plan.
5. Bursts of dozens of simultaneous requests for one night can trip the gap timeout (seen intermittently locally with a 30-request rush; the rush test now uses a 6000 ms gap). The in-flight guard protects seqs already received by the instance.

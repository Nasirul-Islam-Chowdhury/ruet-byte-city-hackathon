# Architecture

## Request path
1. `app.js` reads the raw body and parses it itself, so any bad body is `400 MALFORMED_JSON`.
2. `decide.controller` validates the envelope and waits for the schema to be ready (`ensureSchema`). It looks up the session (config cached per process: it never changes within a night), validates type fields and checks accounts.
3. SESSION_START → `session.service.startSession`: one transaction under the session advisory lock creates the session, accounts, the compiled ruleset (or a default-only one plus 422) and the stored answer for seq 1.
4. Other events → `eventSequencer.submit`: INSERT a `PENDING` row (PK `session_id, seq`). On conflict: `GIVEN_UP` → STALE_SEQ, different canonical payload → PAYLOAD_MISMATCH, processed → stored answer.
5. The request then runs or joins the **pump** and waits for its answer.

## The pump (one per session, cluster-wide)
```
BEGIN
  pg_try_advisory_xact_lock(hash(session))      -- else return: someone else is pumping
  SELECT … FROM sessions … FOR NO KEY UPDATE
  pending = PENDING rows ordered by seq
  loop at next_seq:
     row present  → SAVEPOINT; processEvent(); store answer; next_seq++
     gap          → if oldest buffered event waited ≥ gap_timeout_ms:
                       INSERT GIVEN_UP (if a delivery won the race, stop and retry next pass)
                    else stop
  UPDATE sessions SET next_seq, ruleset_id
COMMIT  → publish answers to local waiters, keep night state warm
```
`processEvent` follows Problem Statement §10: money-in credit → frozen → funds → rules → hold capacity (per Dhaka hour of `ts`) → freeze → ledger effect. Verdicts release or capture holds and mark FRAUD payees.

## Why it is multi-instance safe
- Ordering and exactly-once processing come from the PK and the advisory lock, not from JS memory.
- Balances, holds, hold usage, freezes and answers commit in the same transaction as `next_seq`.
- The in-memory night cache is used only if `next_seq` and `ruleset_id` equal what this process last committed. Otherwise it is reloaded from tables.
- Waiters re-read their row from the database every 150 ms, so an answer produced by another instance is always seen.

## Data model
See `database/schema.sql`: sessions, accounts, events, rulesets, holds, hold_usage, ledger_entries, confirmed_fraud_payees.

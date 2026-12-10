# Event schema (as validated)

Source of truth: `src/validators/event.validator.js`. "req" = must be present and non-null (absent/null → `MISSING_FIELD`); wrong type/format/enum → `INVALID_FIELD`.

## Envelope (all events)
| field | rule |
|---|---|
| `session_id` | req, string |
| `seq` | req, integer ≥ 1 |
| `type` | req, string, one of the 15 types (else `UNKNOWN_TYPE`) |
| `ts`, `received_at` | req, `YYYY-MM-DDTHH:MM:SS+06:00`; `received_at` ≥ `ts` |

Check order: body is an object → envelope → session exists (unless SESSION_START) → type fields → accounts (`UNKNOWN_ACCOUNT`).

## Shared objects
- `customer`: `id`, `segment` (STUDENT, SALARIED, BUSINESS, ELDERLY, EXPAT_FAMILY, GENERAL), `age_band` (18-25, 26-35, 36-45, 46-59, 60+), `account_age_days` ≥0, `last_active_days` ≥0, `avg_monthly_out` ≥0, `home_geo`
- `counterparty`: `account_id`, `bank`, `name`, `first_seen` (key required; `YYYY-MM-DD` or null)
- `beneficiary`: `account_id`, `bank`, `name`
- `merchant`: `id`, `category`, `country`

## Per type
| type | fields |
|---|---|
| SESSION_START | `config`: night_start, night_end, hold_capacity_per_hour, gap_timeout_ms, accounts[{account_id, customer_id, balance}], rules{version, default{decision, reason}, rules[{id, priority, enabled, text}]} |
| RULES_UPDATE | `rules` (ruleset as above) |
| SESSION_END | — |
| ANALYST_VERDICT | `ref_seq` >0, `verdict` FRAUD/LEGIT |
| LOGIN | customer, device_id, geo, success (boolean) |
| SIM_SWAP | customer |
| DEVICE_CHANGE | customer, old_device_id, new_device_id |
| PASSWORD_RESET | customer, device_id, method |
| BENEFICIARY_ADD | customer, beneficiary |
| TRANSFER | customer, account_id, amount (int >0), rail (NPSB/BEFTN/RTGS/INTERNAL), device_id, geo, counterparty, memo (optional) |
| MFS_CASHOUT | customer, account_id, amount, agent_id, geo, memo (optional) |
| CARD_TXN | customer, account_id, amount, card_id, merchant, entry_mode (ONLINE/POS) |
| BILL_PAY | customer, account_id, amount, biller_category |
| SALARY_CREDIT | customer, account_id, amount, source |
| REMITTANCE_IN | customer, account_id, amount, source_country |

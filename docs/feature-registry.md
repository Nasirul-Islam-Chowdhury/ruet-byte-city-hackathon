# Feature registry

Generated from `src/engine/keywordRegistry.js` (the single source of truth). Windows are inclusive `[t−W, t]` on event `ts`; history = valid, non-duplicate, processed events of the same night in seq order. A feature that cannot be computed reads **missing** (null).

## History features (`f.*`)

| keyword | kind | event types | shared key | window (min) | includes current | filter | field |
|---|---|---|---|---|---|---|---|
| `f.agents_90m` | distinct | MFS_CASHOUT | account | 90 | yes | - | agent_id |
| `f.bills_20m` | count | BILL_PAY | account | 20 | no | - | - |
| `f.card_30m` | count | CARD_TXN | card | 30 | no | - | - |
| `f.card_cnt_5m` | count | CARD_TXN | card | 5 | no | - | - |
| `f.card_count_10m` | count | CARD_TXN | card | 10 | no | - | - |
| `f.card_max_120m` | max | CARD_TXN | card | 120 | yes | - | - |
| `f.card_max_30m` | max | CARD_TXN | card | 30 | no | - | - |
| `f.card_txn_15m` | count | CARD_TXN | card | 15 | no | - | - |
| `f.cash_count_60m` | count | MFS_CASHOUT | customer | 60 | no | - | - |
| `f.cash_max_45m` | max | MFS_CASHOUT | account | 45 | no | - | - |
| `f.cashouts_10m` | count | MFS_CASHOUT | account | 10 | no | - | - |
| `f.cp_senders_30m` | distinct | TRANSFER | payee | 30 | yes | - | account_id |
| `f.cust_amt_60m` | sum | TRANSFER, LOGIN | customer | 60 | no | - | - |
| `f.dev_big_60m` | count | TRANSFER, MFS_CASHOUT | device | 60 | no | big10000 | - |
| `f.dev_fail_30m` | count | LOGIN | device | 30 | no | failed | - |
| `f.dev_people_60m` | distinct | LOGIN, TRANSFER | device | 60 | no | - | customer.id |
| `f.devices_60m` | distinct | LOGIN | customer | 60 | no | - | device_id |
| `f.failed_25m` | count | LOGIN | customer | 25 | no | failed | - |
| `f.last_memo` | last | TRANSFER | account | - | no | - | memo |
| `f.last_out_memo` | last | TRANSFER, MFS_CASHOUT | account | - | no | - | memo |
| `f.last_reset_method` | last | PASSWORD_RESET | customer | - | no | - | method |
| `f.mins_since_device_change` | since | DEVICE_CHANGE | customer | - | no | - | - |
| `f.mins_since_fail` | since | LOGIN | customer | - | no | failed | - |
| `f.mins_since_login` | since | LOGIN | customer | - | no | success | - |
| `f.mins_since_out` | since | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | - | no | - | - |
| `f.mins_since_reset` | since | PASSWORD_RESET | customer | - | no | - | - |
| `f.mins_since_sim_swap` | since | SIM_SWAP | customer | - | no | - | - |
| `f.new_device` | last | DEVICE_CHANGE | customer | - | no | - | new_device_id |
| `f.out_cnt_60m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 60 | no | - | - |
| `f.out_new_sum_90m` | sum | TRANSFER | account | 90 | no | newPayee | - |
| `f.out_sum_30m_inc` | sum | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 30 | yes | - | - |
| `f.payers_60m` | distinct | TRANSFER | payee | 60 | no | - | account_id |
| `f.senders_15m` | distinct | TRANSFER | payee | 15 | yes | - | account_id |
| `f.senders_to_cp_60m` | distinct | TRANSFER | payee | 60 | yes | - | account_id |
| `f.small_card_10m` | count | CARD_TXN | card | 10 | no | small100 | - |
| `f.tr_max_60m` | max | TRANSFER | account | 60 | no | - | - |
| `f.failed_logins_20m` | count | LOGIN | customer | 20 | no | failed | - |
| `f.failed_logins_30m` | count | LOGIN | customer | 30 | no | failed | - |
| `f.failed_logins_45m` | count | LOGIN | customer | 45 | no | failed | - |
| `f.failed_logins_60m` | count | LOGIN | customer | 60 | no | failed | - |
| `f.out_count_10m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 10 | no | - | - |
| `f.out_count_15m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 15 | no | - | - |
| `f.out_count_20m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 20 | no | - | - |
| `f.out_count_25m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 25 | no | - | - |
| `f.out_count_30m` | count | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 30 | no | - | - |
| `f.out_sum_15m` | sum | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 15 | no | - | - |
| `f.out_sum_30m` | sum | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 30 | no | - | - |
| `f.out_sum_60m` | sum | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 60 | no | - | - |
| `f.out_sum_90m` | sum | TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY | account | 90 | no | - | - |

## Built-in facts

- `account.balance`
- `txn.hour`
- `txn.geo_is_home`
- `txn.amount_pct_of_monthly_avg`
- `counterparty.is_new`
- `counterparty.first_seen_days`
- `counterparty.confirmed_fraud`
- `counterparty.mins_since_beneficiary_add`

## Event fields (`event.*`)

- `event.type`
- `event.amount`
- `event.account_id`
- `event.customer.id`
- `event.customer.segment`
- `event.customer.age_band`
- `event.customer.account_age_days`
- `event.customer.last_active_days`
- `event.customer.avg_monthly_out`
- `event.customer.home_geo`
- `event.geo`
- `event.device_id`
- `event.rail`
- `event.memo`
- `event.counterparty.account_id`
- `event.counterparty.bank`
- `event.counterparty.name`
- `event.counterparty.first_seen`
- `event.agent_id`
- `event.card_id`
- `event.merchant.id`
- `event.merchant.category`
- `event.merchant.country`
- `event.entry_mode`
- `event.biller_category`
- `event.source`
- `event.source_country`
- `event.success`
- `event.old_device_id`
- `event.new_device_id`
- `event.method`
- `event.beneficiary.account_id`
- `event.beneficiary.bank`
- `event.beneficiary.name`
- `event.ref_seq`
- `event.verdict`

Facts not in this registry compile to `undefined.*` names, which always read missing (Rule Language §1.6).

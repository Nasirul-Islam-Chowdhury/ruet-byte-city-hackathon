// The complete keyword table of Rule Language §2. Nothing here is invented:
// every feature row is encoded as a spec the calculator and the compiler share.
//
// Feature spec fields:
//   kind   count | sum | max | distinct | last | since
//   types  event types that count
//   key    shared key with the current event: account | customer | card | device | payee
//   window minutes (inclusive [t-W, t]); null = no window (last / since)
//   inc    the current event also counts if it qualifies
//   filter null | 'failed' | 'success' | 'big10000' | 'small100' | 'newPayee'
//   field  value read for distinct / last

export const OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

const F = (kind, types, key, window = null, inc = false, filter = null, field = null) => ({
  kind, types, key, window, inc, filter, field,
});

export const FEATURES = {
  'f.agents_90m': F('distinct', ['MFS_CASHOUT'], 'account', 90, true, null, 'agent_id'),
  'f.bills_20m': F('count', ['BILL_PAY'], 'account', 20),
  'f.card_30m': F('count', ['CARD_TXN'], 'card', 30),
  'f.card_cnt_5m': F('count', ['CARD_TXN'], 'card', 5),
  'f.card_count_10m': F('count', ['CARD_TXN'], 'card', 10),
  'f.card_max_120m': F('max', ['CARD_TXN'], 'card', 120, true),
  'f.card_max_30m': F('max', ['CARD_TXN'], 'card', 30),
  'f.card_txn_15m': F('count', ['CARD_TXN'], 'card', 15),
  'f.cash_count_60m': F('count', ['MFS_CASHOUT'], 'customer', 60),
  'f.cash_max_45m': F('max', ['MFS_CASHOUT'], 'account', 45),
  'f.cashouts_10m': F('count', ['MFS_CASHOUT'], 'account', 10),
  'f.cp_senders_30m': F('distinct', ['TRANSFER'], 'payee', 30, true, null, 'account_id'),
  'f.cust_amt_60m': F('sum', ['TRANSFER', 'LOGIN'], 'customer', 60),
  'f.dev_big_60m': F('count', ['TRANSFER', 'MFS_CASHOUT'], 'device', 60, false, 'big10000'),
  'f.dev_fail_30m': F('count', ['LOGIN'], 'device', 30, false, 'failed'),
  'f.dev_people_60m': F('distinct', ['LOGIN', 'TRANSFER'], 'device', 60, false, null, 'customer.id'),
  'f.devices_60m': F('distinct', ['LOGIN'], 'customer', 60, false, null, 'device_id'),
  'f.failed_25m': F('count', ['LOGIN'], 'customer', 25, false, 'failed'),
  'f.last_memo': F('last', ['TRANSFER'], 'account', null, false, null, 'memo'),
  'f.last_out_memo': F('last', ['TRANSFER', 'MFS_CASHOUT'], 'account', null, false, null, 'memo'),
  'f.last_reset_method': F('last', ['PASSWORD_RESET'], 'customer', null, false, null, 'method'),
  'f.mins_since_device_change': F('since', ['DEVICE_CHANGE'], 'customer'),
  'f.mins_since_fail': F('since', ['LOGIN'], 'customer', null, false, 'failed'),
  'f.mins_since_login': F('since', ['LOGIN'], 'customer', null, false, 'success'),
  'f.mins_since_out': F('since', OUT, 'account'),
  'f.mins_since_reset': F('since', ['PASSWORD_RESET'], 'customer'),
  'f.mins_since_sim_swap': F('since', ['SIM_SWAP'], 'customer'),
  'f.new_device': F('last', ['DEVICE_CHANGE'], 'customer', null, false, null, 'new_device_id'),
  'f.out_cnt_60m': F('count', OUT, 'account', 60),
  'f.out_new_sum_90m': F('sum', ['TRANSFER'], 'account', 90, false, 'newPayee'),
  'f.out_sum_30m_inc': F('sum', OUT, 'account', 30, true),
  'f.payers_60m': F('distinct', ['TRANSFER'], 'payee', 60, false, null, 'account_id'),
  'f.senders_15m': F('distinct', ['TRANSFER'], 'payee', 15, true, null, 'account_id'),
  'f.senders_to_cp_60m': F('distinct', ['TRANSFER'], 'payee', 60, true, null, 'account_id'),
  'f.small_card_10m': F('count', ['CARD_TXN'], 'card', 10, false, 'small100'),
  'f.tr_max_60m': F('max', ['TRANSFER'], 'account', 60),
};
for (const n of [20, 30, 45, 60]) FEATURES[`f.failed_logins_${n}m`] = F('count', ['LOGIN'], 'customer', n, false, 'failed');
for (const n of [10, 15, 20, 25, 30]) FEATURES[`f.out_count_${n}m`] = F('count', OUT, 'account', n);
for (const n of [15, 30, 60, 90]) FEATURES[`f.out_sum_${n}m`] = F('sum', OUT, 'account', n);

export const KEY_PATHS = {
  account: 'account_id',
  customer: 'customer.id',
  card: 'card_id',
  device: 'device_id',
  payee: 'counterparty.account_id',
};

export const BUILTINS = [
  'account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
];

export const EVENT_FIELDS = [
  'event.type', 'event.amount', 'event.account_id', 'event.customer.id', 'event.customer.segment',
  'event.customer.age_band', 'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo', 'event.geo', 'event.device_id',
  'event.rail', 'event.memo', 'event.counterparty.account_id', 'event.counterparty.bank',
  'event.counterparty.name', 'event.counterparty.first_seen', 'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country', 'event.entry_mode',
  'event.biller_category', 'event.source', 'event.source_country', 'event.success',
  'event.old_device_id', 'event.new_device_id', 'event.method', 'event.beneficiary.account_id',
  'event.beneficiary.bank', 'event.beneficiary.name', 'event.ref_seq', 'event.verdict',
];

export const KNOWN_FACTS = new Set([...Object.keys(FEATURES), ...BUILTINS, ...EVENT_FIELDS]);
export const isKnownFact = (name) => KNOWN_FACTS.has(name);

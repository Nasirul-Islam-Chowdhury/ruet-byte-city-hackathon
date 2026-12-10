// Request validation (Problem Statement §7, §8.4).
// A schema-driven validator: absent/null required field -> MISSING_FIELD,
// wrong type or impossible value -> INVALID_FIELD. Unlisted fields are ignored.
import {
  AGE_BANDS, ApiError, ENTRY_MODES, ERR, EVENT_TYPES, RAILS, SEGMENTS, VERDICTS,
} from '../constants/index.js';
import { isBool, isInt, isObj, isStr, parseDateDay, parseTs } from '../utils/index.js';

const invalid = () => { throw new ApiError(ERR.INVALID_FIELD); };
const missing = () => { throw new ApiError(ERR.MISSING_FIELD); };

const str = (v) => { if (!isStr(v)) invalid(); };
const bool = (v) => { if (!isBool(v)) invalid(); };
const posInt = (v) => { if (!isInt(v) || v <= 0) invalid(); };
const nonNegInt = (v) => { if (!isInt(v) || v < 0) invalid(); };
const ts = (v) => { if (!parseTs(v)) invalid(); };
const oneOf = (vals) => (v) => { if (!isStr(v) || !vals.includes(v)) invalid(); };
const date = (v) => { if (parseDateDay(v) === null) invalid(); };

/** spec: { field: [checker, mode] } mode: 'req' | 'opt' (absent or null ok) | 'key' (key required, null ok) */
function checkObject(obj, spec) {
  if (!isObj(obj)) invalid();
  for (const [name, [, mode]] of Object.entries(spec)) {
    if (mode === 'req' && (obj[name] === undefined || obj[name] === null)) missing();
    if (mode === 'key' && !(name in obj)) missing();
  }
  for (const [name, [check]] of Object.entries(spec)) {
    const v = obj[name];
    if (v !== undefined && v !== null) check(v);
  }
}
const R = (c) => [c, 'req'];
const obj = (spec) => (v) => checkObject(v, spec);

const CUSTOMER = obj({
  id: R(str), segment: R(oneOf(SEGMENTS)), age_band: R(oneOf(AGE_BANDS)),
  account_age_days: R(nonNegInt), last_active_days: R(nonNegInt), avg_monthly_out: R(nonNegInt),
  home_geo: R(str),
});
const COUNTERPARTY = obj({ account_id: R(str), bank: R(str), name: R(str), first_seen: [date, 'key'] });
const BENEFICIARY = obj({ account_id: R(str), bank: R(str), name: R(str) });
const MERCHANT = obj({ id: R(str), category: R(str), country: R(str) });
const RULESET = (v) => {
  if (!isObj(v) || !Array.isArray(v.rules) || !isObj(v.default)) invalid();
};
const ACCOUNTS = (v) => {
  if (!Array.isArray(v)) invalid();
  for (const a of v) checkObject(a, { account_id: R(str), customer_id: R(str), balance: R(nonNegInt) });
};
const CONFIG = obj({
  night_start: R(ts), night_end: R(ts), hold_capacity_per_hour: R(nonNegInt),
  gap_timeout_ms: R(posInt), accounts: R(ACCOUNTS), rules: R(RULESET),
});
const MEMO = [str, 'opt'];

export const TYPE_FIELDS = {
  ANALYST_VERDICT: { ref_seq: R(posInt), verdict: R(oneOf(VERDICTS)) },
  BENEFICIARY_ADD: { customer: R(CUSTOMER), beneficiary: R(BENEFICIARY) },
  BILL_PAY: { customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), biller_category: R(str) },
  CARD_TXN: {
    customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), card_id: R(str),
    merchant: R(MERCHANT), entry_mode: R(oneOf(ENTRY_MODES)),
  },
  DEVICE_CHANGE: { customer: R(CUSTOMER), old_device_id: R(str), new_device_id: R(str) },
  LOGIN: { customer: R(CUSTOMER), device_id: R(str), geo: R(str), success: R(bool) },
  MFS_CASHOUT: {
    customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), agent_id: R(str), geo: R(str), memo: MEMO,
  },
  PASSWORD_RESET: { customer: R(CUSTOMER), device_id: R(str), method: R(str) },
  REMITTANCE_IN: { customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), source_country: R(str) },
  RULES_UPDATE: { rules: R(RULESET) },
  SALARY_CREDIT: { customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), source: R(str) },
  SESSION_END: {},
  SESSION_START: { config: R(CONFIG) },
  SIM_SWAP: { customer: R(CUSTOMER) },
  TRANSFER: {
    customer: R(CUSTOMER), account_id: R(str), amount: R(posInt), rail: R(oneOf(RAILS)),
    device_id: R(str), geo: R(str), counterparty: R(COUNTERPARTY), memo: MEMO,
  },
};

/** Checks that need no session. Returns { sessionId, seq, type }. */
export function validateEnvelope(ev) {
  if (!isObj(ev)) throw new ApiError(ERR.MALFORMED_JSON);
  for (const f of ['session_id', 'seq', 'type']) if (ev[f] === undefined || ev[f] === null) missing();
  if (!isStr(ev.session_id)) invalid();
  if (!isInt(ev.seq) || ev.seq < 1) invalid();
  if (!isStr(ev.type)) invalid();
  if (!EVENT_TYPES.includes(ev.type)) throw new ApiError(ERR.UNKNOWN_TYPE);
  return { sessionId: ev.session_id, seq: ev.seq, type: ev.type };
}

/** Type-specific checks (run after UNKNOWN_SESSION). */
export function validateBody(ev) {
  checkObject(ev, { ts: R(ts), received_at: R(ts), ...TYPE_FIELDS[ev.type] });
  if (parseTs(ev.received_at).epoch < parseTs(ev.ts).epoch) invalid(); // received_at never earlier than ts
}

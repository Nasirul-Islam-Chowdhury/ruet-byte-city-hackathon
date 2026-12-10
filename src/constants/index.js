// Official enums (Problem Statement §7-§8, Rule Language §2).

export const EVENT_TYPES = [
  'ANALYST_VERDICT', 'BENEFICIARY_ADD', 'BILL_PAY', 'CARD_TXN', 'DEVICE_CHANGE', 'LOGIN',
  'MFS_CASHOUT', 'PASSWORD_RESET', 'REMITTANCE_IN', 'RULES_UPDATE', 'SALARY_CREDIT',
  'SESSION_END', 'SESSION_START', 'SIM_SWAP', 'TRANSFER',
];
export const MONEY_IN = new Set(['SALARY_CREDIT', 'REMITTANCE_IN']);
export const MONEY_OUT = new Set(['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY']);
export const isMoney = (t) => MONEY_IN.has(t) || MONEY_OUT.has(t);

export const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'];
export const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'];
export const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'];
export const ENTRY_MODES = ['ONLINE', 'POS'];
export const VERDICTS = ['FRAUD', 'LEGIT'];

export const DECISIONS = ['APPROVE', 'HOLD', 'DECLINE'];
export const SEVERITY = { APPROVE: 0, HOLD: 1, DECLINE: 2 };
export const FRAUD_REASONS = [
  'ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION',
];
export const SYSTEM_REASONS = { FROZEN: 'ACCOUNT_FROZEN', FUNDS: 'INSUFFICIENT_FUNDS', CAPACITY: 'HOLD_CAPACITY_EXCEEDED' };

export const ERR = {
  MALFORMED_JSON: [400, 'MALFORMED_JSON'],
  MISSING_FIELD: [400, 'MISSING_FIELD'],
  INVALID_FIELD: [400, 'INVALID_FIELD'],
  UNKNOWN_TYPE: [400, 'UNKNOWN_TYPE'],
  UNKNOWN_SESSION: [400, 'UNKNOWN_SESSION'],
  UNKNOWN_ACCOUNT: [400, 'UNKNOWN_ACCOUNT'],
  PAYLOAD_MISMATCH: [409, 'PAYLOAD_MISMATCH'],
  STALE_SEQ: [409, 'STALE_SEQ'],
  COMPILATION_FAILED: [422, 'COMPILATION_FAILED'],
};

export class ApiError extends Error {
  constructor([status, code]) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const ACK = Object.freeze({ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });
export const ack = () => ({ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });

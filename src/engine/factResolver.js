// Resolves any fact keyword for the current event (Rule Language §1.5).
// Returns null for "missing". Anything outside the keyword table is missing.
import { MONEY_OUT } from '../constants/index.js';
import { BUILTINS, EVENT_FIELDS, FEATURES } from './keywordRegistry.js';
import { computeFeature } from './featureCalculator.js';
import { getPath, parseDateDay, parseTs } from '../utils/index.js';

const EVENT_FIELD_SET = new Set(EVENT_FIELDS);
const BUILTIN_SET = new Set(BUILTINS);

/** ctx: { available, fraudPayees: Set<string> } */
export function computeBuiltin(name, ev, history, ctx) {
  const isOut = MONEY_OUT.has(ev.type);
  switch (name) {
    case 'account.balance': return isOut ? ctx.available : null;
    case 'txn.hour': return isOut ? parseTs(ev.ts).h : null;
    case 'txn.geo_is_home':
      if (!isOut || ev.geo === undefined || ev.geo === null) return null;
      return ev.geo === getPath(ev, 'customer.home_geo');
    case 'txn.amount_pct_of_monthly_avg': {
      if (!isOut) return null;
      const avg = getPath(ev, 'customer.avg_monthly_out') ?? 0;
      return Math.floor((ev.amount * 100) / Math.max(1, avg));
    }
    default: break;
  }
  if (ev.type !== 'TRANSFER') return null; // counterparty.* facts: transfers only
  const cp = ev.counterparty || {};
  switch (name) {
    case 'counterparty.is_new': return cp.first_seen === null || cp.first_seen === undefined;
    case 'counterparty.first_seen_days': {
      const day = parseDateDay(cp.first_seen);
      return day === null ? null : parseTs(ev.ts).dayIndex - day;
    }
    case 'counterparty.confirmed_fraud': return ctx.fraudPayees.has(cp.account_id);
    case 'counterparty.mins_since_beneficiary_add': {
      const cust = getPath(ev, 'customer.id');
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const h = history[i];
        if (h.type === 'BENEFICIARY_ADD' && getPath(h, 'customer.id') === cust
          && getPath(h, 'beneficiary.account_id') === cp.account_id) {
          return Math.floor((ev._t - h._t) / 60);
        }
      }
      return null;
    }
    default: return null;
  }
}

export function resolveFact(name, ev, history, ctx) {
  if (name.startsWith('event.')) {
    return EVENT_FIELD_SET.has(name) ? getPath(ev, name.slice(6)) : null;
  }
  if (BUILTIN_SET.has(name)) return computeBuiltin(name, ev, history, ctx);
  if (FEATURES[name]) return computeFeature(name, ev, history);
  return null;
}

/** Memoising fact source for one event. */
export class FactCache {
  constructor(ev, history, ctx) {
    this.ev = ev; this.history = history; this.ctx = ctx; this.values = new Map();
  }

  get(name) {
    if (!this.values.has(name)) this.values.set(name, resolveFact(name, this.ev, this.history, this.ctx));
    return this.values.get(name);
  }
}

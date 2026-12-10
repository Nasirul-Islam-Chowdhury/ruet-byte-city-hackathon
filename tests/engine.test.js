// Pure engine tests (no database): operators, ordering, features, compiler.
import { describe, expect, it } from 'vitest';
import { evalLeaf, evaluate } from '../src/engine/ruleEvaluator.js';
import { runRuleset } from '../src/engine/ruleEngine.js';
import { computeFeature } from '../src/engine/featureCalculator.js';
import { FEATURES } from '../src/engine/keywordRegistry.js';
import { parseRuleText } from '../src/engine/ruleParser.js';
import { T_ATO02_A, T_ATO02_B, T_ATO03 } from './helpers.js';
import { parseTs } from '../src/utils/index.js';

const facts = (m) => ({ get: (k) => (k in m ? m[k] : null) });

describe('operators (Rule Language §1.4)', () => {
  it('is strict about types', () => {
    expect(evalLeaf('eq', true, 1)).toBe(false);
    expect(evalLeaf('eq', 1, true)).toBe(false);
    expect(evalLeaf('eq', '7000', 7000)).toBe(false);
    expect(evalLeaf('eq', 'Cash', 'cash')).toBe(false);
    expect(evalLeaf('eq', ' a', 'a')).toBe(false);
    expect(evalLeaf('gte', '5', 1)).toBe(false);
    expect(evalLeaf('gt', true, 0)).toBe(false);
  });
  it('treats missing as false except for is_missing (incl. neq / not_in)', () => {
    expect(evalLeaf('neq', null, 'x')).toBe(false);
    expect(evalLeaf('not_in', null, ['x'])).toBe(false);
    expect(evalLeaf('is_missing', null, null)).toBe(true);
    expect(evalLeaf('is_missing', '', null)).toBe(false);
    expect(evaluate({ not: { fact: 'f', op: 'neq', value: 'x' } }, facts({}))).toBe(true);
  });
  it('handles empty lists and groups', () => {
    expect(evalLeaf('in', 'a', [])).toBe(false);
    expect(evalLeaf('not_in', 'a', [])).toBe(true);
    expect(evalLeaf('contains_any', 'a', [])).toBe(false);
    expect(evaluate({ all: [] }, facts({}))).toBe(true);
    expect(evaluate({ any: [] }, facts({}))).toBe(false);
    expect(evalLeaf('in', 1, ['1', true])).toBe(false);
  });
  it('contains_any normalises NFC + case and matches substrings', () => {
    expect(evalLeaf('contains_any', 'Invest BONUS now', ['bonus'])).toBe(true);
    expect(evalLeaf('contains_any', 'x', [''])).toBe(true);
    expect(evalLeaf('contains_any', 'টাকা পাঠান', ['পাঠান'])).toBe(true);
    expect(evalLeaf('contains_any', 'Café', ['café'])).toBe(true);
    expect(evalLeaf('contains_any', 5, ['5'])).toBe(false);
  });
});

describe('ruleset execution', () => {
  const R = (id, priority, decision, reason, opts = {}) => ({
    id, priority, enabled: opts.enabled ?? true, when: opts.when ?? { all: [] },
    then: { decision, reason, freeze: !!opts.freeze }, stop: !!opts.stop,
  });
  const rs = (rules) => ({ version: 'v', default: { decision: 'APPROVE', reason: 'NONE' }, rules });
  it('orders by priority then id codepoint, honours stop and disabled', () => {
    const out = runRuleset(rs([
      R('b', 10, 'HOLD', 'MULE_ACTIVITY'),
      R('a', 10, 'APPROVE', 'NONE'),
      R('Z', 5, 'DECLINE', 'CARD_TESTING', { enabled: false }),
      R('c', 20, 'DECLINE', 'ACCOUNT_TAKEOVER', { stop: true, freeze: true }),
      R('d', 30, 'HOLD', 'DORMANT_REACTIVATION'),
    ]), facts({}));
    expect(out.matched).toEqual(['a', 'b', 'c']);
    expect(out.decision).toBe('DECLINE');
    expect(out.freeze).toBe(true);
    expect(out.reasonCodes).toEqual(['MULE_ACTIVITY', 'ACCOUNT_TAKEOVER']);
  });
  it('uses the default when nothing matches and reports facts of all enabled rules', () => {
    const out = runRuleset(rs([
      R('a', 1, 'DECLINE', 'MULE_ACTIVITY', { when: { fact: 'f.out_count_10m', op: 'gte', value: 5 } }),
      R('b', 2, 'DECLINE', 'MULE_ACTIVITY', { enabled: false, when: { fact: 'f.tr_max_60m', op: 'gte', value: 5 } }),
      R('c', 3, 'DECLINE', 'MULE_ACTIVITY', { when: { fact: 'event.amount', op: 'gte', value: 5 } }),
    ]), facts({ 'f.out_count_10m': 0, 'event.amount': 1 }));
    expect(out).toMatchObject({ decision: 'APPROVE', reasonCodes: ['NONE'], matched: [] });
    expect(out.facts).toEqual({ 'f.out_count_10m': 0 });
  });
});

describe('features (Rule Language §2)', () => {
  const at = (h, m) => parseTs(`2026-12-10T${h}:${m}:00+06:00`).epoch;
  const ev = (type, h, m, extra = {}) => ({
    type, _t: at(h, m), ts: `2026-12-10T${h}:${m}:00+06:00`, account_id: 'A-1', customer: { id: 'C-1' }, ...extra,
  });
  it('every keyword of the table is registered', () => {
    expect(Object.keys(FEATURES).length).toBe(49);
  });
  it('windows are inclusive and the current event is excluded unless stated', () => {
    const hist = [ev('TRANSFER', 22, '00', { amount: 5 }), ev('BILL_PAY', 22, '10', { amount: 7 })];
    const cur = ev('TRANSFER', 22, '20', { amount: 100 });
    expect(computeFeature('f.out_count_20m', cur, hist)).toBe(2); // 22:00 is exactly t-20
    expect(computeFeature('f.out_count_10m', cur, hist)).toBe(1);
    expect(computeFeature('f.out_sum_30m', cur, hist)).toBe(12);
    expect(computeFeature('f.out_sum_30m_inc', cur, hist)).toBe(112);
    expect(computeFeature('f.tr_max_60m', cur, hist)).toBe(5);
    expect(computeFeature('f.mins_since_out', cur, hist)).toBe(10);
    expect(computeFeature('f.card_max_30m', cur, hist)).toBe(null); // no card on a transfer -> missing
  });
  it('distinct counters include the current event where the table says so', () => {
    const t = (h, m, acct) => ev('TRANSFER', h, m, { account_id: acct, counterparty: { account_id: 'X-1' } });
    const hist = [t(22, '00', 'A-1'), t(22, '05', 'A-2')];
    const cur = t(22, '10', 'A-3');
    expect(computeFeature('f.senders_15m', cur, hist)).toBe(3);
    expect(computeFeature('f.payers_60m', cur, hist)).toBe(2);
    expect(computeFeature('f.cp_senders_30m', cur, hist)).toBe(3);
  });
  it('failed logins, last memo, minutes since', () => {
    const hist = [
      ev('LOGIN', 22, '00', { success: false, device_id: 'D' }),
      ev('LOGIN', 22, '05', { success: true, device_id: 'D' }),
      ev('TRANSFER', 22, '06', { memo: 'first' }),
      ev('TRANSFER', 22, '07', { memo: null }),
      ev('SIM_SWAP', 22, '08'),
    ];
    const cur = ev('TRANSFER', 22, '30', { device_id: 'D' });
    expect(computeFeature('f.failed_logins_30m', cur, hist)).toBe(1);
    expect(computeFeature('f.failed_25m', cur, hist)).toBe(0);
    expect(computeFeature('f.dev_fail_30m', cur, hist)).toBe(1);
    expect(computeFeature('f.mins_since_login', cur, hist)).toBe(25);
    expect(computeFeature('f.mins_since_sim_swap', cur, hist)).toBe(22);
    expect(computeFeature('f.last_memo', cur, hist)).toBe(null); // latest transfer has no memo
  });
});

describe('rule compiler (Rule Language §1.7)', () => {
  const ATO02 = {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      { any: [{ fact: 'event.amount', op: 'gte', value: 50000 }, { fact: 'f.out_count_10m', op: 'gte', value: 1 }] },
    ],
  };
  it('compiles the official examples exactly', () => {
    expect(parseRuleText(T_ATO02_A)).toEqual({ when: ATO02, then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true }, stop: true });
    expect(parseRuleText(T_ATO02_B)).toEqual({ when: ATO02, then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true }, stop: true });
    expect(parseRuleText(T_ATO03)).toEqual({
      when: { all: [{ fact: 'f.failed_logins_45m', op: 'gte', value: 2 }, { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 }] },
      then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
      stop: false,
    });
  });

  const cases = [
    ['If the memo contains any of these, ignoring case: "gift card", "বিকাশ", "Invest", approve it with no fraud reason, and keep checking the rest.',
      { fact: 'event.memo', op: 'contains_any', value: ['gift card', 'বিকাশ', 'Invest'] }],
    ['If the transfer is sent by RTGS, hold it for the analysts as mule activity, and keep checking the rest.',
      { fact: 'event.rail', op: 'eq', value: 'RTGS' }],
    ["If the merchant's country is none of these: \"BD\", decline it as card testing, and don't check any further rules.",
      { fact: 'event.merchant.country', op: 'not_in', value: ['BD'] }],
    ['When the number of earlier card payments on the same card in the 5 minutes before this one is more than 3, decline it as card testing and keep checking the rest.',
      { fact: 'f.card_cnt_5m', op: 'gt', value: 3 }],
    ['If the number of different MFS agents used for cash-outs from this account in the 90 minutes before this one, this one included, is at least 3, hold it as mule activity and keep checking the rest.',
      { fact: 'f.agents_90m', op: 'gte', value: 3 }],
    ['If it is not the case that both the customer is elderly and the amount is less than 1000 Taka, approve it with no fraud reason and keep checking the rest.',
      { not: { all: [{ fact: 'event.customer.segment', op: 'eq', value: 'ELDERLY' }, { fact: 'event.amount', op: 'lt', value: 1000 }] } }],
    ['If the customer is aged 60 or more and the memo is missing or null, hold it for the analysts as a social engineering scam, and keep checking the rest.',
      { all: [{ fact: 'event.customer.age_band', op: 'eq', value: '60+' }, { fact: 'event.memo', op: 'is_missing', value: null }] }],
    ['If the customer failed to log in 3 or more times in the 15 minutes before this event, decline it as an account takeover and keep checking the rest.',
      { fact: 'undefined.count_login_15m', op: 'gte', value: 3 }],
    ['If the account balance is no more than 500 Taka, hold it for the analysts as a dormant reactivation, and keep checking the rest.',
      { fact: 'account.balance', op: 'lte', value: 500 }],
    ['If the days since the customer was last active is 180 or more, and the amount is at least 90 percent of their average monthly outgoing amount, decline it as a dormant reactivation and keep checking the rest.',
      { all: [{ fact: 'event.customer.last_active_days', op: 'gte', value: 180 }, { fact: 'txn.amount_pct_of_monthly_avg', op: 'gte', value: 90 }] }],
    ['If any one of these is true: the rail is one of NPSB, RTGS, or the amount is the number 1, approve it with no fraud reason, and keep checking the rest.',
      { any: [{ fact: 'event.rail', op: 'in', value: ['NPSB', 'RTGS'] }, { fact: 'event.amount', op: 'eq', value: 1 }] }],
    ['If all of an empty list of conditions are met, which is always true, approve it with no fraud reason and keep checking the rest.',
      { all: [] }],
    ['If the customer segment is one of an empty list of values, which is never true, decline it as mule activity and keep checking the rest.',
      { fact: 'event.customer.segment', op: 'in', value: [] }],
    ['If the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 60 minutes before this one is more than 200000 Taka, hold it for the analysts as mule activity, and keep checking the rest.',
      { fact: 'f.out_sum_60m', op: 'gt', value: 200000 }],
    ['If the minutes since this customer last added this payee as a beneficiary is less than 30, hold it for the analysts as a social engineering scam and keep checking the rest.',
      { fact: 'counterparty.mins_since_beneficiary_add', op: 'lt', value: 30 }],
  ];
  it.each(cases)('%s', (text, when) => {
    expect(parseRuleText(text).when).toEqual(when);
  });

  it('rejects text it cannot read', () => {
    expect(() => parseRuleText('Hello there.')).toThrow();
    expect(() => parseRuleText('If the amount is 5, approve it with no fraud reason.')).toThrow(); // stop not said
  });
});

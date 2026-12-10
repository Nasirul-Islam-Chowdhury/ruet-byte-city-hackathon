// End-to-end story modelled on Night 0 (P-03): SIM swap, failed logins,
// RULES_UPDATE mid-night, HOLD, DECLINE+FREEZE, frozen account, verdicts.
import { describe, expect, it } from 'vitest';
import {
  CUST, env, post, rule, sid, start, T_ATO02_A, T_ATO02_B, T_ATO03, transfer, ts,
} from './helpers.js';

const login = (S, seq, t, success = false, device = 'D-x') => env(S, seq, 'LOGIN', t, {
  customer: CUST, device_id: device, geo: 'Dhaka', success,
});

describe('a full night', () => {
  const S = sid('P03');
  it('runs the P-03 style story exactly', async () => {
    let r = await post(start(S, [rule('R-ATO-02', 10, T_ATO02_A)]));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });

    await post(env(S, 2, 'SIM_SWAP', ts(23, 0), { customer: CUST }));
    // out-of-order wave: 4 before 3
    const [r4, r3] = await Promise.all([post(login(S, 4, ts(23, 6))), post(login(S, 3, ts(23, 5)))]);
    expect(r3.body.decision).toBe('ACK');
    expect(r4.body.decision).toBe('ACK');

    r = await post(env(S, 5, 'RULES_UPDATE', ts(23, 10), {
      rules: {
        version: 'R-2', default: { decision: 'APPROVE', reason: 'NONE' },
        rules: [rule('R-ATO-02', 10, T_ATO02_B), rule('R-ATO-03', 20, T_ATO03)],
      },
    }));
    expect(r.body).toEqual({ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });

    const e6 = transfer(S, 6, ts(23, 20), 15000);
    r = await post(e6);
    expect(r.body).toMatchObject({
      decision: 'HOLD', reason_codes: ['ACCOUNT_TAKEOVER'], matched_rules: ['R-ATO-03'], actions: [], balance_after: 85000,
    });
    // the failed logins before the RULES_UPDATE are still counted
    expect(r.body.facts).toEqual({
      'f.mins_since_sim_swap': 20, 'counterparty.is_new': true, 'f.out_count_10m': 0, 'f.failed_logins_45m': 2,
    });
    expect(typeof r.body.explanation).toBe('string');

    // idempotency
    const dup = await post(e6);
    expect(dup.status).toBe(200);
    expect(dup.body).toEqual(r.body);
    const mismatch = await post({ ...e6, amount: 1 });
    expect([mismatch.status, mismatch.body]).toEqual([409, { error: 'PAYLOAD_MISMATCH' }]);

    r = await post(transfer(S, 7, ts(23, 22), 1000));
    expect(r.body).toMatchObject({
      decision: 'DECLINE', reason_codes: ['ACCOUNT_TAKEOVER'], matched_rules: ['R-ATO-02'],
      actions: [{ type: 'FREEZE', account_id: 'A-113' }], balance_after: 85000,
    });

    r = await post(transfer(S, 8, ts(23, 23), 10, { firstSeen: '2026-01-01' }));
    expect(r.body).toMatchObject({ decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [] });

    r = await post(env(S, 9, 'SALARY_CREDIT', ts(23, 24), { customer: CUST, account_id: 'A-113', amount: 5000, source: 'ACME' }));
    expect(r.body).toMatchObject({ decision: 'APPROVE', reason_codes: ['NONE'], balance_after: 90000 });

    r = await post(env(S, 10, 'ANALYST_VERDICT', ts(23, 30), { ref_seq: 6, verdict: 'FRAUD' }));
    expect(r.body.decision).toBe('ACK');
    // repeated verdict: no second release
    await post(env(S, 11, 'ANALYST_VERDICT', ts(23, 31), { ref_seq: 6, verdict: 'FRAUD' }));
    r = await post(env(S, 12, 'REMITTANCE_IN', ts(23, 32), { customer: CUST, account_id: 'A-113', amount: 1, source_country: 'MY' }));
    expect(r.body.balance_after).toBe(105001);

    r = await post(env(S, 13, 'SESSION_END', ts(23, 59)));
    expect(r.body.decision).toBe('ACK');
  });
});

describe('holds, capacity, verdicts, INTERNAL', () => {
  it('caps holds per Dhaka hour and captures LEGIT internal transfers', async () => {
    const S = sid('HOLD');
    const holdText = 'If the amount is at least 1000 Taka, hold it for the analysts as mule activity, and keep checking the rest.';
    await post(start(S, [rule('R-H', 10, holdText)], { cap: 1 }));
    let r = await post(transfer(S, 2, ts(22, 5), 2000, { rail: 'INTERNAL', payee: 'A-200' }));
    expect(r.body).toMatchObject({ decision: 'HOLD', reason_codes: ['MULE_ACTIVITY'], balance_after: 98000 });
    r = await post(transfer(S, 3, ts(22, 6), 2000, { rail: 'INTERNAL', payee: 'A-200' }));
    expect(r.body).toMatchObject({ decision: 'APPROVE', reason_codes: ['HOLD_CAPACITY_EXCEEDED'], matched_rules: ['R-H'], balance_after: 96000 });
    // the approved INTERNAL transfer credited A-200 immediately (5000 + 2000)
    r = await post(env(S, 4, 'SALARY_CREDIT', ts(22, 7), {
      customer: { ...CUST, id: 'C-200' }, account_id: 'A-200', amount: 1, source: 'X',
    }));
    expect(r.body.balance_after).toBe(7001);
    // next hour has fresh capacity
    r = await post(transfer(S, 5, ts(23, 1), 2000));
    expect(r.body.decision).toBe('HOLD');
    // LEGIT on the first hold: captured, receiver credited
    await post(env(S, 6, 'ANALYST_VERDICT', ts(23, 2), { ref_seq: 2, verdict: 'LEGIT' }));
    r = await post(env(S, 7, 'SALARY_CREDIT', ts(23, 3), {
      customer: { ...CUST, id: 'C-200' }, account_id: 'A-200', amount: 1, source: 'X',
    }));
    expect(r.body.balance_after).toBe(9002);
  });

  it('marks a payee as confirmed fraud after a FRAUD verdict on a transfer', async () => {
    const S = sid('CF');
    const text = 'If the payee has been confirmed by the analysts as a fraudster, decline it as mule activity, and keep checking the rest.';
    await post(start(S, [rule('R-CF', 10, text)]));
    let r = await post(transfer(S, 2, ts(22, 5), 100, { payee: 'X-9' }));
    expect(r.body).toMatchObject({ decision: 'APPROVE', facts: { 'counterparty.confirmed_fraud': false } });
    await post(env(S, 3, 'ANALYST_VERDICT', ts(22, 6), { ref_seq: 2, verdict: 'FRAUD' }));
    r = await post(transfer(S, 4, ts(22, 7), 100, { payee: 'X-9' }));
    expect(r.body).toMatchObject({ decision: 'DECLINE', reason_codes: ['MULE_ACTIVITY'], balance_after: 99900 });
  });

  it('answers 422 for an uncompilable SESSION_START and then uses the default', async () => {
    const S = sid('BAD');
    const r = await post(start(S, [rule('R-X', 10, 'Something entirely unrelated to the rule language.')]));
    expect([r.status, r.body]).toEqual([422, { error: 'COMPILATION_FAILED' }]);
    const again = await post(start(S, [rule('R-X', 10, 'Something entirely unrelated to the rule language.')]));
    expect([again.status, again.body]).toEqual([422, { error: 'COMPILATION_FAILED' }]);
    const t = await post(transfer(S, 2, ts(22, 1), 10));
    expect(t.body).toMatchObject({ decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [] });
  });

  it('a failed RULES_UPDATE answers 422 and keeps the previous ruleset', async () => {
    const S = sid('RU');
    const holdText = 'If the amount is at least 1000 Taka, hold it for the analysts as mule activity, and keep checking the rest.';
    await post(start(S, [rule('R-H', 10, holdText)], { cap: 5 }));
    const bad = env(S, 2, 'RULES_UPDATE', ts(22, 1), {
      rules: { version: 'R-bad', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [rule('R-X', 1, 'Gibberish that is not a rule.')] },
    });
    let r = await post(bad);
    expect([r.status, r.body]).toEqual([422, { error: 'COMPILATION_FAILED' }]);
    r = await post(bad); // duplicate gets the same 422
    expect([r.status, r.body]).toEqual([422, { error: 'COMPILATION_FAILED' }]);
    r = await post(transfer(S, 3, ts(22, 2), 2000));
    expect(r.body).toMatchObject({ decision: 'HOLD', matched_rules: ['R-H'] });
  });
});

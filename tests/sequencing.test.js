// Ordering, lost events, stale copies, idempotency, concurrency, isolation, validation.
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  CUST, env, getApp, post, sid, start, transfer, ts,
} from './helpers.js';

describe('sequencing', () => {
  it('gives up a lost seq after gap_timeout_ms and answers a late copy with STALE_SEQ', async () => {
    const S = sid('GAP');
    await post(start(S, []));
    const t0 = Date.now();
    const r = await post(env(S, 3, 'SIM_SWAP', ts(22, 5), { customer: CUST })); // seq 2 lost
    const waited = Date.now() - t0;
    expect(r.status).toBe(200);
    expect(waited).toBeGreaterThan(1400);
    expect(waited).toBeLessThan(4000);
    const late = await post(env(S, 2, 'SIM_SWAP', ts(22, 1), { customer: CUST }));
    expect([late.status, late.body]).toEqual([409, { error: 'STALE_SEQ' }]);
  });

  it('an invalid event does not take its turn; the valid one with that seq does', async () => {
    const S = sid('INV');
    await post(start(S, []));
    const bad = await post(transfer(S, 2, ts(22, 1), 0));
    expect([bad.status, bad.body]).toEqual([400, { error: 'INVALID_FIELD' }]);
    const good = await post(transfer(S, 2, ts(22, 1), 10, { firstSeen: '2025-01-01' }));
    expect(good.body).toMatchObject({ decision: 'APPROVE', balance_after: 99990 });
  });

  it('processes a shuffled wave in seq order', async () => {
    const S = sid('OOO');
    await post(start(S, [], { balance: 1000 }));
    // seq 2 spends 600 first; only then 3 and 4 (600 each) see 400 left
    const evs = [2, 3, 4].map((q) => transfer(S, q, ts(22, q), 600, { firstSeen: '2025-01-01' }));
    const [r4, r2, r3] = await Promise.all([post(evs[2]), post(evs[0]), post(evs[1])]);
    expect(r2.body.decision).toBe('APPROVE');
    expect(r3.body.reason_codes).toEqual(['INSUFFICIENT_FUNDS']);
    expect(r4.body.reason_codes).toEqual(['INSUFFICIENT_FUNDS']);
  });
});

describe('concurrency', () => {
  it('a rush of 30 debits on one account never overdraws', async () => {
    // long gap timeout: this test is about overdraft safety, not lost-event timing
    const S = sid('RUSH');
    await post(start(S, [], { balance: 10000, gap: 6000 }));
    const evs = [];
    for (let i = 2; i < 32; i += 1) evs.push(transfer(S, i, ts(22, 10, i), 1000, { firstSeen: '2025-01-01' }));
    const rs = await Promise.all(evs.reverse().map((e) => post(e)));
    const decisions = rs.map((r) => r.body.decision);
    expect(decisions.filter((d) => d === 'APPROVE').length).toBe(10);
    expect(rs.filter((r) => r.body.reason_codes?.[0] === 'INSUFFICIENT_FUNDS').length).toBe(20);
    // duplicates fired concurrently get the identical answer
    const again = await Promise.all(evs.slice(0, 5).map((e) => post(e)));
    again.forEach((r, i) => expect(r.body).toEqual(rs[i].body));
  });

  it('two nights with the same account ids never share state', async () => {
    const [A, B] = [sid('ISO'), sid('ISO')];
    await Promise.all([post(start(A, [], { balance: 500 })), post(start(B, [], { balance: 900 }))]);
    const [ra, rb] = await Promise.all([
      post(transfer(A, 2, ts(22, 1), 100, { firstSeen: '2025-01-01' })),
      post(transfer(B, 2, ts(22, 1), 100, { firstSeen: '2025-01-01' })),
    ]);
    expect(ra.body.balance_after).toBe(400);
    expect(rb.body.balance_after).toBe(800);
  });
});

describe('validation', () => {
  it('maps every malformed input to the official error', async () => {
    const app = await getApp();
    let r = await request(app).post('/decide').set('Content-Type', 'application/json').send('{oops');
    expect([r.status, r.body]).toEqual([400, { error: 'MALFORMED_JSON' }]);
    r = await request(app).post('/decide').set('Content-Type', 'application/json').send('[1,2]');
    expect(r.body).toEqual({ error: 'MALFORMED_JSON' });
    r = await post(env('nope', 2, 'SIM_SWAP', ts(22, 1), { customer: CUST }));
    expect(r.body).toEqual({ error: 'UNKNOWN_SESSION' });

    const S = sid('VAL');
    await post(start(S, []));
    expect((await post(env(S, 9, 'WIRE', ts(22, 1)))).body).toEqual({ error: 'UNKNOWN_TYPE' });
    expect((await post(transfer(S, 9, ts(22, 1), -5))).body).toEqual({ error: 'INVALID_FIELD' });
    expect((await post(transfer(S, 9, ts(22, 1), 5.5))).body).toEqual({ error: 'INVALID_FIELD' });
    expect((await post(transfer(S, 9, ts(22, 1), 5, { account: 'A-999' }))).body).toEqual({ error: 'UNKNOWN_ACCOUNT' });
    expect((await post(transfer(S, 9, ts(22, 1), 5, { rail: 'INTERNAL', payee: 'A-nope' }))).body).toEqual({ error: 'UNKNOWN_ACCOUNT' });
    expect((await post(transfer(S, 9, ts(22, 1), 5, { rail: 'SWIFT' }))).body).toEqual({ error: 'INVALID_FIELD' });
    expect((await post(transfer(S, 9, '2026-12-10 22:01:00', 5))).body).toEqual({ error: 'INVALID_FIELD' });
    const noFirstSeen = transfer(S, 9, ts(22, 1), 5);
    delete noFirstSeen.counterparty.first_seen;
    expect((await post(noFirstSeen)).body).toEqual({ error: 'MISSING_FIELD' });
    const nullAmount = transfer(S, 9, ts(22, 1), null);
    expect((await post(nullAmount)).body).toEqual({ error: 'MISSING_FIELD' });
    const noMemo = transfer(S, 9, ts(22, 1), 5, { firstSeen: '2025-01-01' });
    delete noMemo.memo;
    expect((await post(noMemo)).status).toBe(200); // memo is optional
  });

  it('health is fast and static', async () => {
    const r = await request(await getApp()).get('/health');
    expect([r.status, r.body]).toEqual([200, { status: 'ok' }]);
  });
});

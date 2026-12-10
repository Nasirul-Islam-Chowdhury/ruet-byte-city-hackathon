// Official Night 0 (P-03): replay as recorded and compare every answer.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { post } from './helpers.js';

const night = JSON.parse(fs.readFileSync(new URL('../fixtures/Night_Watch_Night_0.json', import.meta.url), 'utf8'));
const FIELDS = ['decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after', 'facts'];

describe('Night 0 replay', () => {
  it('answers every delivery exactly as the reference', async () => {
    const got = new Map();
    const d = night.deliveries;
    for (let i = 0; i < d.length;) {
      if (d[i].wave !== 'ooo') { got.set(i, await post(d[i].event)); i += 1; continue; }
      const block = d.map((x, j) => [x, j]).filter(([x]) => x.wave === 'ooo' && x.block === d[i].block);
      const order = night.waves[d[i].block].order;
      const sorted = order.map((q) => block.find(([x]) => x.event.seq === q));
      const res = await Promise.all(sorted.map(([x]) => post(x.event)));
      sorted.forEach(([, j], k) => got.set(j, res[k]));
      i += block.length;
    }
    d.forEach((x, i) => {
      const r = got.get(i);
      expect(r.status, `seq ${x.event.seq}`).toBe(x.status);
      for (const f of FIELDS) if (f in x.body) expect(r.body[f], `seq ${x.event.seq} ${f}`).toEqual(x.body[f]);
    });
    // a full second delivery of the night is all duplicates: identical answers
    for (const x of d) expect((await post(x.event)).body).toEqual(expect.objectContaining({ decision: x.body.decision }));
  });
});

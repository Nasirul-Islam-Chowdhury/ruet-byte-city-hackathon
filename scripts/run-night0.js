// Replay a recorded night (e.g. Night_Watch_Night_0.json) against a running
// service and compare every answer field by field.
//
//   node scripts/run-night0.js <night.json> [baseUrl=http://localhost:3000]
//
// Accepted shapes (the file format is read defensively):
//   [ event, ... ]                                   -> replay only, no comparison
//   { events: [ event, ... ], expected: [ ... ] }    -> expected[i] answers events[i]
//   [ { event|request|payload, expected|response|answer, status? }, ... ]
// An expected entry may be a body or { status, body }.
// Seq 1 is sent alone; the rest go in shuffled waves of 5 with <=100 ms stagger,
// like the grader. Duplicates in the file are sent as they appear.
import fs from 'node:fs';

const [file, base = 'http://localhost:3000'] = process.argv.slice(2);
if (!file) {
  console.error('usage: node scripts/run-night0.js <night.json> [baseUrl]');
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));

function normalise(doc) {
  if (Array.isArray(doc)) {
    return doc.map((x) => {
      const ev = x.event || x.request || x.payload || x.body;
      if (ev && typeof ev === 'object' && ev.type) return { ev, exp: x.expected ?? x.response ?? x.answer, status: x.status };
      return { ev: x };
    });
  }
  const evs = doc.events || doc.deliveries || [];
  const exp = doc.expected || doc.responses || doc.answers || [];
  return evs.map((e, i) => {
    const ev = e.event || e.request || e.payload || e;
    const body = e.expected ?? e.response ?? e.body ?? exp[i];
    return { ev, exp: body, status: e.status, wave: e.wave, block: e.block };
  });
}

const items = normalise(raw);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function send(it) {
  const t0 = Date.now();
  const res = await fetch(`${base}/decide`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(it.ev),
  });
  it.got = { status: res.status, body: await res.json().catch(() => null), ms: Date.now() - t0 };
}

const waveOrders = (raw.waves || []).map((w) => w.order);
if (items.some((i) => i.wave)) {
  // replay as recorded: 'seq' one at a time; an 'ooo' block concurrently, in the file's order, 20 ms apart
  for (let i = 0; i < items.length;) {
    const it = items[i];
    if (it.wave !== 'ooo') { await send(it); i += 1; continue; }
    const block = items.filter((x) => x.wave === 'ooo' && x.block === it.block);
    const order = waveOrders[it.block] || block.map((x) => x.ev.seq);
    const sorted = order.map((q) => block.find((x) => x.ev.seq === q)).filter(Boolean);
    await Promise.all(sorted.map(async (x, k) => { await sleep(k * 20); await send(x); }));
    i += block.length;
  }
} else {
  const first = items.filter((i) => i.ev.seq === 1);
  const rest = items.filter((i) => i.ev.seq !== 1);
  for (const it of first) await send(it);
  for (let i = 0; i < rest.length; i += 5) {
    const wave = rest.slice(i, i + 5).sort(() => Math.random() - 0.5);
    await Promise.all(wave.map(async (it, k) => { await sleep(k * 20); await send(it); }));
  }
}

// ---------------------------------------------------------------- compare
const FIELDS = ['decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after', 'facts', 'error'];
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let compared = 0; let ok = 0;
const fieldMiss = Object.fromEntries(FIELDS.map((f) => [f, 0]));
for (const it of items) {
  if (it.exp === undefined) continue;
  compared += 1;
  const expBody = it.exp && typeof it.exp === 'object' && 'body' in it.exp ? it.exp.body : it.exp;
  const expStatus = it.exp?.status ?? it.status;
  const diffs = [];
  if (expStatus !== undefined && expStatus !== it.got.status) diffs.push(`status ${it.got.status} != ${expStatus}`);
  for (const f of FIELDS) {
    if (!expBody || !(f in expBody)) continue;
    const g = it.got.body?.[f];
    const e = expBody[f];
    const same = f === 'facts' ? eq(Object.entries(g || {}).sort(), Object.entries(e || {}).sort()) : eq(g, e);
    if (!same) { diffs.push(`${f}: got ${JSON.stringify(g)} want ${JSON.stringify(e)}`); fieldMiss[f] += 1; }
  }
  if (diffs.length) console.log(`seq ${it.ev.seq} (${it.ev.type}) ${diffs.join(' | ')}`);
  else ok += 1;
}
const slow = items.filter((i) => i.got.ms > 2000).length;
console.log(`\nsent ${items.length}, compared ${compared}, exact ${ok}, mismatched ${compared - ok}, >2s ${slow}`);
console.log('mismatches per field:', fieldMiss);
process.exitCode = compared - ok ? 1 : 0;

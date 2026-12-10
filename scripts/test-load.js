// Load test: N parallel nights, each with M transfers fired concurrently.
//   node scripts/test-load.js [baseUrl=http://localhost:3000] [nights=5] [events=40]
// Checks: no overdraft, all answers 200, latency percentiles.
const [base = 'http://localhost:3000', nightsArg = '5', eventsArg = '40'] = process.argv.slice(2);
const NIGHTS = Number(nightsArg); const EVENTS = Number(eventsArg);
const ts = (m) => `2026-12-10T22:${String(Math.floor(m / 60) % 60).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}+06:00`;
const cust = { id: 'C-1', segment: 'GENERAL', age_band: '26-35', account_age_days: 400, last_active_days: 1, avg_monthly_out: 20000, home_geo: 'Dhaka' };

async function post(ev) {
  const t0 = Date.now();
  const r = await fetch(`${base}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ev) });
  return { status: r.status, body: await r.json(), ms: Date.now() - t0 };
}

async function night(i) {
  const S = `LOAD-${Date.now()}-${i}`;
  await post({
    session_id: S, seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0),
    config: {
      night_start: ts(0), night_end: ts(3599), hold_capacity_per_hour: 2, gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }],
      rules: { version: 'L', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
    },
  });
  const evs = Array.from({ length: EVENTS }, (_, k) => ({
    session_id: S, seq: k + 2, type: 'TRANSFER', ts: ts(k + 1), received_at: ts(k + 1), customer: cust,
    account_id: 'A-1', amount: 1000, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'B', name: 'N', first_seen: '2025-01-01' },
  }));
  const res = await Promise.all(evs.sort(() => Math.random() - 0.5).map(post));
  const approved = res.filter((r) => r.body.decision === 'APPROVE').length;
  return { res, approved };
}

const t0 = Date.now();
const out = await Promise.all(Array.from({ length: NIGHTS }, (_, i) => night(i)));
const all = out.flatMap((o) => o.res);
const ms = all.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
console.log(`requests ${all.length} in ${Date.now() - t0} ms; non-200: ${all.filter((r) => r.status !== 200).length}`, JSON.stringify([...new Set(all.filter((r) => r.status !== 200).map((r) => `${r.status} ${JSON.stringify(r.body)}`))]));
console.log(`approved per night (must be 10): ${out.map((o) => o.approved).join(', ')}`);
console.log(`latency ms p50 ${pct(0.5)} p95 ${pct(0.95)} max ${ms[ms.length - 1]}`);
process.exitCode = out.every((o) => o.approved === 10) ? 0 : 1;

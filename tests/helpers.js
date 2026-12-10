// Shared test helpers: app bootstrap on the test database and event builders.
import { inject } from 'vitest';
import request from 'supertest';

let app;
export async function getApp() {
  if (app) return app;
  process.env.DATABASE_URL = inject('dbUrl');
  process.env.DB_SSL = 'false';
  process.env.LOG_LEVEL = 'silent';
  const { createApp } = await import('../src/app.js');
  const { migrate } = await import('../src/config/database.js');
  await migrate();
  // one persistent server, like the grader talking to a deployed service
  app = createApp().listen(0);
  return app;
}

export const post = async (ev) => request(await getApp()).post('/decide').send(ev);

let n = 0;
export const sid = (p = 'S') => `${p}-${process.pid}-${Date.now()}-${n++}`;
export const ts = (h, m, s = 0) => `2026-12-10T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+06:00`;
export const CUST = {
  id: 'C-113', segment: 'SALARIED', age_band: '26-35', account_age_days: 1460,
  last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Rajshahi',
};
export const env = (session, seq, type, t, extra = {}) => ({ session_id: session, seq, type, ts: t, received_at: t, ...extra });
export const transfer = (session, seq, t, amount, o = {}) => env(session, seq, 'TRANSFER', t, {
  customer: o.customer || CUST, account_id: o.account || 'A-113', amount, rail: o.rail || 'NPSB',
  device_id: o.device || 'D-ff02', geo: o.geo || 'Dhaka',
  counterparty: { account_id: o.payee || 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders', first_seen: o.firstSeen ?? null },
  memo: o.memo ?? 'invest bonus',
});
export const start = (session, rules, o = {}) => env(session, 1, 'SESSION_START', ts(22, 0), {
  config: {
    night_start: ts(22, 0), night_end: ts(23, 59), hold_capacity_per_hour: o.cap ?? 1, gap_timeout_ms: o.gap ?? 1500,
    accounts: [
      { account_id: 'A-113', customer_id: 'C-113', balance: o.balance ?? 100000 },
      { account_id: 'A-200', customer_id: 'C-200', balance: 5000 },
    ],
    rules: { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules },
  },
});
export const rule = (id, priority, text, enabled = true) => ({ id, priority, enabled, text });

export const T_ATO02_A = "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.";
export const T_ATO02_B = "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.";
export const T_ATO03 = "If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.";

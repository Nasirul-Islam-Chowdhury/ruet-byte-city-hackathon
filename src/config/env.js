import 'dotenv/config';

// Vercel/Neon integrations name the variable DATABASE_URL or POSTGRES_URL.
const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';

export const env = {
  PORT: Number(process.env.PORT || 3000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL: dbUrl || 'postgres://postgres:postgres@localhost:5432/nightwatch',
  // serverless: many small instances, so keep each pool small
  DB_POOL_MAX: Number(process.env.DB_POOL_MAX || (process.env.VERCEL ? 5 : 20)),
  // Managed Postgres (Render, Neon, ...) needs TLS; local does not.
  DB_SSL: process.env.DB_SSL ? process.env.DB_SSL === 'true' : /render\.com|neon\.tech|supabase|sslmode=require/.test(dbUrl),
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  // A /decide call must answer inside the grader's 8 s; keep a safety margin.
  REQUEST_BUDGET_MS: Number(process.env.REQUEST_BUDGET_MS || 7500),
  POLL_MS: Number(process.env.POLL_MS || 15),
};

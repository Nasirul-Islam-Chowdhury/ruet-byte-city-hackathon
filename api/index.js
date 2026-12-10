// Vercel serverless entry: every request goes to the Express app.
// Correctness does not depend on this instance staying alive: ordering,
// locks and all state are in PostgreSQL, and each /decide drives the pump itself.
import { createApp } from '../src/app.js';
import { ensureSchema } from '../src/config/database.js';

ensureSchema().catch(() => {}); // warm up; /decide awaits it again (retried on failure)

export default createApp();

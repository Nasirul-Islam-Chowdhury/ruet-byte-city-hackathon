// POST /decide: validate -> session -> sequencer -> stored answer.
import { ApiError, ERR, isMoney } from '../constants/index.js';
import { ensureSchema } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { submit } from '../services/eventSequencer.service.js';
import { getSessionConfig, startSession } from '../services/session.service.js';
import { validateBody, validateEnvelope } from '../validators/event.validator.js';

export async function decide(req, res) {
  const deadline = Date.now() + env.REQUEST_BUDGET_MS;
  const ev = req.body;
  try {
    const { sessionId, type } = validateEnvelope(ev);
    await ensureSchema();
    let session = await getSessionConfig(sessionId);
    if (!session && type !== 'SESSION_START') throw new ApiError(ERR.UNKNOWN_SESSION);
    validateBody(ev);

    if (!session) {
      const started = await startSession(ev);
      if (started) return res.status(started[0]).json(started[1]);
      session = await getSessionConfig(sessionId); // lost a race: it is a duplicate now
    }
    if (isMoney(type) && !session.accounts.has(ev.account_id)) throw new ApiError(ERR.UNKNOWN_ACCOUNT);
    if (type === 'TRANSFER' && ev.rail === 'INTERNAL' && !session.accounts.has(ev.counterparty.account_id)) {
      throw new ApiError(ERR.UNKNOWN_ACCOUNT);
    }

    const [status, body] = await submit(ev, deadline);
    return res.status(status).json(body);
  } catch (e) {
    if (e instanceof ApiError) return res.status(e.status).json({ error: e.code });
    logger.error({ err: e.message, session: ev?.session_id, seq: ev?.seq }, 'decide failed');
    return res.status(500).json({ error: 'INTERNAL_ERROR' });
  }
}

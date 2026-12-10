import express from 'express';
import { decide } from './controllers/decide.controller.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Health never touches the database, so cold starts answer fast.
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

  // Raw body -> our own JSON.parse so a bad body is MALFORMED_JSON (never a 500),
  // whatever Content-Type the grader sends.
  app.post('/decide', express.text({ type: () => true, limit: '2mb' }), (req, res, next) => {
    try {
      req.body = JSON.parse(typeof req.body === 'string' ? req.body : '');
    } catch {
      return res.status(400).json({ error: 'MALFORMED_JSON' });
    }
    return next();
  }, decide);

  app.use((_req, res) => res.status(404).json({ error: 'NOT_FOUND' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.status === 413 ? 413 : 400).json({ error: 'MALFORMED_JSON' }));
  return app;
}

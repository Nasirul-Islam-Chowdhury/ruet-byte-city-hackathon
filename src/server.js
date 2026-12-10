import { createApp } from './app.js';
import { closePool, ensureSchema } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';

const app = createApp();
// Listen first so /health is ready immediately; the schema is applied right after.
const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'Night Watch listening'));
server.keepAliveTimeout = 65000;

ensureSchema()
  .then(() => logger.info('database schema ready'))
  .catch((e) => logger.error({ err: e.message }, 'migration failed'));

function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  server.close(() => closePool().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => logger.error({ err: String(e) }, 'unhandled rejection'));

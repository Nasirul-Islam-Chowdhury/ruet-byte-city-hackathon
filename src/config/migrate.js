// npm run migrate
import { closePool, migrate } from './database.js';
import { logger } from './logger.js';

migrate()
  .then(() => logger.info('schema ready'))
  .catch((e) => { logger.error({ err: e.message }, 'migration failed'); process.exitCode = 1; })
  .finally(closePool);

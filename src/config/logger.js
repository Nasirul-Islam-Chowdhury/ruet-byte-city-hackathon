import pino from 'pino';

// Payloads are never logged in full (they carry customer profile data).
export const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

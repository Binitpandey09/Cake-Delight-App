'use strict';

const pino = require('pino');

const config = require('../config');

/**
 * The single logger instance for this service.
 *
 * `base` puts the service name on every line, so logs from five services in one
 * aggregated stream stay attributable. The request id is added per-request by
 * pino-http (see src/app.js), which exposes a child logger as `req.log`.
 *
 * Nothing in this project uses console.* — the `no-console` ESLint rule enforces it.
 */
const logger = pino({
  level: config.logLevel,
  base: { service: config.serviceName },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    // Emit the level as its name ("info") rather than its number (30), so the
    // logs are readable without a pretty-printer in kubectl logs.
    level: (label) => ({ level: label }),
  },
});

module.exports = logger;

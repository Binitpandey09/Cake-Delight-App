'use strict';

const dotenv = require('dotenv');
const Joi = require('joi');

// Load .env if one exists. Variables already present in the environment always
// win, which is how Kubernetes and Docker supply configuration in later phases.
dotenv.config({ quiet: true });

/**
 * Configuration loading and validation.
 *
 * This is the ONLY file in the service permitted to read `process.env`. Every
 * other module imports the frozen object exported below. That single rule is
 * what makes the configuration surface of the service auditable at a glance.
 *
 * There are no in-source defaults for hosts, ports or URLs. PORT and
 * SERVICE_NAME are required with no fallback, so a misconfigured deployment
 * fails immediately and loudly at startup rather than silently binding some
 * arbitrary port and appearing to work.
 */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),

  PORT: Joi.number().port().required().messages({
    'any.required': 'PORT is required (catalog-service listens on 3001)',
  }),

  SERVICE_NAME: Joi.string().trim().min(1).required().messages({
    'any.required': 'SERVICE_NAME is required (expected "catalog-service")',
  }),

  LOG_LEVEL: Joi.string()
    .valid(...LOG_LEVELS)
    .default('info'),

  // Optional in Phase 0 — nothing connects to MongoDB yet. Phase 1 changes
  // `.optional()` to `.required()`, which is the whole change needed here.
  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\//)
    .optional()
    .messages({
      'string.pattern.base': 'MONGO_URI must start with mongodb:// or mongodb+srv://',
    }),
}).unknown(true); // Other variables may exist in the environment; ignore them.

const { value: env, error } = schema.validate(process.env, { abortEarly: false });

if (error) {
  const lines = [
    '',
    'CONFIGURATION ERROR - catalog-service cannot start.',
    '',
    ...error.details.map((detail) => `  - ${detail.message}`),
    '',
    '  Every variable this service needs, with safe local defaults, is in',
    '  .env.example next to package.json. To fix this:',
    '',
    '      cp .env.example .env      (Windows: copy .env.example .env)',
    '',
  ];
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exit(1);
}

const config = Object.freeze({
  env: env.NODE_ENV,
  serviceName: env.SERVICE_NAME,
  port: env.PORT,
  logLevel: env.LOG_LEVEL,

  /** Maximum JSON request body. Not a host or port, so it is a constant here. */
  bodyLimit: '100kb',

  /** Phase 1 onward. Undefined in Phase 0. */
  mongoUri: env.MONGO_URI,
});

module.exports = config;

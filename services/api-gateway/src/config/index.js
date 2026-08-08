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
 * other module imports the frozen object exported below.
 *
 * The gateway is the clearest illustration of why no host may be hardcoded: the
 * same built image routes to `http://localhost:3001` on a developer's laptop and
 * to `http://catalog-service:3001` inside Kubernetes, resolved by cluster DNS,
 * with no code difference whatsoever. The four upstream URLs are required from
 * Phase 5 onward, when proxying is implemented; in Phase 0 the gateway routes
 * nothing, so they are optional and merely validated for shape.
 */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

const serviceUrl = Joi.string().uri({ scheme: ['http', 'https'] });

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),

  PORT: Joi.number().port().required().messages({
    'any.required': 'PORT is required (api-gateway listens on 8080)',
  }),

  SERVICE_NAME: Joi.string().trim().min(1).required().messages({
    'any.required': 'SERVICE_NAME is required (expected "api-gateway")',
  }),

  LOG_LEVEL: Joi.string()
    .valid(...LOG_LEVELS)
    .default('info'),

  // Optional in Phase 0 — proxy routing arrives in Phase 5, which makes all
  // four required.
  CATALOG_SERVICE_URL: serviceUrl.optional(),
  ORDER_SERVICE_URL: serviceUrl.optional(),
  RATING_SERVICE_URL: serviceUrl.optional(),
  NOTIFICATION_SERVICE_URL: serviceUrl.optional(),

  // `*` is correct for local development and the single-cluster demo. A real
  // deployment would name the frontend origin explicitly.
  CORS_ORIGIN: Joi.string().trim().min(1).default('*'),

  PROXY_TIMEOUT_MS: Joi.number().integer().min(100).max(60000).default(5000),
}).unknown(true); // Other variables may exist in the environment; ignore them.

const { value: env, error } = schema.validate(process.env, { abortEarly: false });

if (error) {
  const lines = [
    '',
    'CONFIGURATION ERROR - api-gateway cannot start.',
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

  corsOrigin: env.CORS_ORIGIN,
  proxyTimeoutMs: env.PROXY_TIMEOUT_MS,

  /** Upstream targets — consumed by the Phase 5 proxy. Undefined in Phase 0. */
  services: Object.freeze({
    catalog: env.CATALOG_SERVICE_URL,
    order: env.ORDER_SERVICE_URL,
    rating: env.RATING_SERVICE_URL,
    notification: env.NOTIFICATION_SERVICE_URL,
  }),
});

module.exports = config;

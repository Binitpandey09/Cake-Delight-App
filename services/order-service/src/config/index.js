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
 * The Order Service is the only service with both an outbound REST dependency
 * (Catalog) and an outbound broker dependency (RabbitMQ). Neither host appears
 * anywhere in source — CATALOG_SERVICE_URL is `http://localhost:3001` locally
 * and `http://catalog-service:3001` under Kubernetes, and the code is identical.
 * That is precisely what makes one built image runnable in both places.
 */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),

  PORT: Joi.number().port().required().messages({
    'any.required': 'PORT is required (order-service listens on 3002)',
  }),

  SERVICE_NAME: Joi.string().trim().min(1).required().messages({
    'any.required': 'SERVICE_NAME is required (expected "order-service")',
  }),

  LOG_LEVEL: Joi.string()
    .valid(...LOG_LEVELS)
    .default('info'),

  // Optional in Phase 0 — nothing connects to MongoDB yet. Phase 2 makes it required.
  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\//)
    .optional()
    .messages({
      'string.pattern.base': 'MONGO_URI must start with mongodb:// or mongodb+srv://',
    }),

  // Optional in Phase 0 — the synchronous Catalog call arrives in Phase 2.
  CATALOG_SERVICE_URL: Joi.string().uri({ scheme: ['http', 'https'] }).optional().messages({
    'string.uri': 'CATALOG_SERVICE_URL must be an absolute http(s) URL',
  }),

  // Optional in Phase 0 — the event publisher arrives in Phase 3.
  RABBITMQ_URL: Joi.string()
    .pattern(/^amqps?:\/\//)
    .optional()
    .messages({
      'string.pattern.base': 'RABBITMQ_URL must start with amqp:// or amqps://',
    }),
  RABBITMQ_EXCHANGE: Joi.string().trim().min(1).optional(),
  RABBITMQ_ROUTING_KEY: Joi.string().trim().min(1).optional(),

  HTTP_TIMEOUT_MS: Joi.number().integer().min(100).max(60000).default(3000),
  HTTP_MAX_RETRIES: Joi.number().integer().min(0).max(10).default(2),
}).unknown(true); // Other variables may exist in the environment; ignore them.

const { value: env, error } = schema.validate(process.env, { abortEarly: false });

if (error) {
  const lines = [
    '',
    'CONFIGURATION ERROR - order-service cannot start.',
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

  /** Phase 2 onward. Undefined in Phase 0. */
  mongoUri: env.MONGO_URI,

  /** Synchronous dependency — Phase 2 onward. Undefined in Phase 0. */
  catalogServiceUrl: env.CATALOG_SERVICE_URL,

  /** Outbound HTTP behaviour for the Catalog call. */
  http: Object.freeze({
    timeoutMs: env.HTTP_TIMEOUT_MS,
    maxRetries: env.HTTP_MAX_RETRIES,
  }),

  /** Event publishing — Phase 3 onward. Values undefined in Phase 0. */
  rabbitmq: Object.freeze({
    url: env.RABBITMQ_URL,
    exchange: env.RABBITMQ_EXCHANGE,
    routingKey: env.RABBITMQ_ROUTING_KEY,
  }),
});

module.exports = config;

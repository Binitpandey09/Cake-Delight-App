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
 * The whole broker topology from docs/event-contract.md is configuration, not
 * code: exchange, queue, routing key, dead-letter exchange, dead-letter queue
 * and the retry limit. Nothing about the topology is hardcoded anywhere.
 */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),

  PORT: Joi.number().port().required().messages({
    'any.required': 'PORT is required (notification-service listens on 3004)',
  }),

  SERVICE_NAME: Joi.string().trim().min(1).required().messages({
    'any.required': 'SERVICE_NAME is required (expected "notification-service")',
  }),

  LOG_LEVEL: Joi.string()
    .valid(...LOG_LEVELS)
    .default('info'),

  // Optional in Phase 0 — nothing connects to MongoDB yet. Phase 4 makes it required.
  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\//)
    .optional()
    .messages({
      'string.pattern.base': 'MONGO_URI must start with mongodb:// or mongodb+srv://',
    }),

  // Optional in Phase 0 — the event consumer arrives in Phase 4.
  RABBITMQ_URL: Joi.string()
    .pattern(/^amqps?:\/\//)
    .optional()
    .messages({
      'string.pattern.base': 'RABBITMQ_URL must start with amqp:// or amqps://',
    }),
  RABBITMQ_EXCHANGE: Joi.string().trim().min(1).optional(),
  RABBITMQ_QUEUE: Joi.string().trim().min(1).optional(),
  RABBITMQ_ROUTING_KEY: Joi.string().trim().min(1).optional(),
  RABBITMQ_DLX: Joi.string().trim().min(1).optional(),
  RABBITMQ_DLQ: Joi.string().trim().min(1).optional(),

  MAX_DELIVERY_ATTEMPTS: Joi.number().integer().min(1).max(10).default(3),
}).unknown(true); // Other variables may exist in the environment; ignore them.

const { value: env, error } = schema.validate(process.env, { abortEarly: false });

if (error) {
  const lines = [
    '',
    'CONFIGURATION ERROR - notification-service cannot start.',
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

  /** Phase 4 onward. Undefined in Phase 0. */
  mongoUri: env.MONGO_URI,

  /** Event consumption — Phase 4 onward. Values undefined in Phase 0. */
  rabbitmq: Object.freeze({
    url: env.RABBITMQ_URL,
    exchange: env.RABBITMQ_EXCHANGE,
    queue: env.RABBITMQ_QUEUE,
    routingKey: env.RABBITMQ_ROUTING_KEY,
    deadLetterExchange: env.RABBITMQ_DLX,
    deadLetterQueue: env.RABBITMQ_DLQ,
    maxDeliveryAttempts: env.MAX_DELIVERY_ATTEMPTS,
  }),
});

module.exports = config;

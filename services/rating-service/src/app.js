'use strict';

const express = require('express');
const pinoHttp = require('pino-http');

const config = require('./config');
const errorHandler = require('./middleware/errorHandler');
const notFound = require('./middleware/notFound');
const requestId = require('./middleware/requestId');
const routes = require('./routes');
const logger = require('./utils/logger');

/**
 * The configured Express application.
 *
 * This module never calls `listen`. src/server.js owns the socket. Keeping them
 * apart is what lets Supertest drive the app in-process, with no port bound and
 * no port conflicts when Jest runs several suites at once.
 */
const app = express();

// Do not advertise the framework.
app.disable('x-powered-by');
// Behind the API Gateway (and behind a Kubernetes Service), the client address
// arrives in X-Forwarded-For.
app.set('trust proxy', true);

// ---------------------------------------------------------------------------
// Middleware order is deliberate. See docs/conventions.md before changing it.
// ---------------------------------------------------------------------------

// 1. Request id — first, so every later log line and error carries it.
app.use(requestId);

// 2. Request logging — after the id exists, before anything can fail.
app.use(
  pinoHttp({
    logger,
    genReqId: (req) => req.id,
    customProps: (req) => ({ requestId: req.id }),
    // Health probes fire every few seconds in Kubernetes; logging them at info
    // would bury real traffic.
    customLogLevel: (req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      if (req.url === '/health' || req.url === '/ready') return 'debug';
      return 'info';
    },
  }),
);

// 3. Body parsing, with a size limit so a huge body cannot exhaust memory.
app.use(express.json({ limit: config.bodyLimit }));

// 4. CORS — API Gateway only. The four services are never called from a browser.

// 5. Routes.
app.use(routes);

// 6. Unmatched routes become a 404 ApiError.
app.use(notFound);

// 7. Central error handler — must be last.
app.use(errorHandler);

module.exports = app;

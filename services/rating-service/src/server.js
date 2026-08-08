'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { runShutdownHooks } = require('./utils/shutdown');

/**
 * Process entry point: binds the socket and owns the lifecycle.
 *
 * Everything about the HTTP surface lives in src/app.js. This file exists only
 * to start it and to shut it down cleanly.
 */

/** Hard deadline for a graceful shutdown before the process is killed anyway. */
const FORCE_EXIT_MS = 10_000;

const server = app.listen(config.port, () => {
  // `service` is not repeated here — logger.base already puts it on every line,
  // and passing it again emits a duplicate JSON key.
  logger.info(
    {
      port: config.port,
      env: config.env,
      nodeVersion: process.version,
      pid: process.pid,
    },
    `${config.serviceName} listening on port ${config.port}`,
  );
});

server.on('error', (err) => {
  logger.fatal({ err, port: config.port }, `failed to bind port ${config.port}`);
  process.exit(1);
});

let shuttingDown = false;

/**
 * Graceful shutdown.
 *
 * Kubernetes sends SIGTERM on pod termination and waits before sending SIGKILL.
 * Without this handler the process dies immediately and every in-flight request
 * is dropped — which happens on every scale-down and every rolling update, so it
 * would be a routine source of user-visible errors rather than a rare one.
 *
 * Order matters: stop accepting new connections first, let in-flight requests
 * finish, then close dependency connections. Closing MongoDB while a request is
 * still running would fail that request during a shutdown meant to be graceful.
 *
 * Dependency teardown comes from the registry in utils/shutdown.js, so Phase 1
 * can register the Mongo disconnect and Phase 3 the RabbitMQ channel close
 * without this file ever changing again.
 */
async function shutdown(signal) {
  if (shuttingDown) {
    logger.warn({ signal }, 'shutdown already in progress, ignoring signal');
    return;
  }
  shuttingDown = true;

  logger.info({ signal }, `${config.serviceName} received ${signal}, shutting down gracefully`);

  // If anything hangs, exit anyway rather than waiting for SIGKILL.
  // `unref` keeps this timer from holding the process open by itself.
  const forceExit = setTimeout(() => {
    logger.fatal(
      { signal, timeoutMs: FORCE_EXIT_MS },
      `graceful shutdown exceeded ${FORCE_EXIT_MS}ms, forcing exit`,
    );
    process.exit(1);
  }, FORCE_EXIT_MS);
  forceExit.unref();

  try {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    logger.info('http server closed, no longer accepting connections');

    await runShutdownHooks(logger);

    clearTimeout(forceExit);
    logger.info({ signal }, `${config.serviceName} shutdown complete`);
    process.exit(0);
  } catch (err) {
    clearTimeout(forceExit);
    logger.error({ err, signal }, 'error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// A promise rejection or exception that reaches here means the process is in an
// unknown state. Log it with full context, then shut down rather than continuing
// to serve traffic from a process we can no longer reason about.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception');
  shutdown('uncaughtException');
});

module.exports = server;

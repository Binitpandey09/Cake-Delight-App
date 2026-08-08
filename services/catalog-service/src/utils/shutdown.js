'use strict';

/**
 * Shutdown-hook registry used by the graceful shutdown in src/server.js.
 *
 * Phase 0 registers nothing. Later phases register their own teardown without
 * ever editing server.js again:
 *
 *   const { onShutdown } = require('../utils/shutdown');
 *   onShutdown('mongo', () => mongoose.disconnect());        // Phase 1
 *   onShutdown('rabbitmq', () => channel.close());           // Phase 3
 *
 * Hooks run in reverse registration order, so dependencies opened last are
 * closed first. One hook throwing never prevents the others from running — a
 * failed close must not leave a connection leaked behind it.
 */

/** @type {Array<{name: string, fn: Function}>} */
const hooks = [];

/**
 * Register a teardown function to run during graceful shutdown.
 *
 * @param {string} name   shown in the shutdown logs
 * @param {Function} fn   () => void | Promise<void>
 */
function onShutdown(name, fn) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('shutdown hook name must be a non-empty string');
  }
  if (typeof fn !== 'function') {
    throw new TypeError(`shutdown hook "${name}" must be a function`);
  }
  hooks.push({ name, fn });
}

/** Remove every registered hook. Used by tests. */
function clear() {
  hooks.length = 0;
}

/** Names of everything currently registered, in registration order. */
function registered() {
  return hooks.map((hook) => hook.name);
}

/**
 * Run every hook, most recently registered first.
 *
 * @param {object} logger pino logger used to report progress
 * @returns {Promise<void>} resolves once every hook has settled
 */
async function runShutdownHooks(logger) {
  for (const hook of [...hooks].reverse()) {
    try {
      await hook.fn();
      logger.info({ hook: hook.name }, `closed ${hook.name}`);
    } catch (err) {
      logger.error({ err, hook: hook.name }, `failed to close ${hook.name}`);
    }
  }
}

module.exports = { onShutdown, clear, registered, runShutdownHooks };

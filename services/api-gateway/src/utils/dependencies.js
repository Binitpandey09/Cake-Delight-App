'use strict';

/**
 * Dependency registry backing GET /ready.
 *
 * Phase 0 has no dependencies, so the registry is empty and /ready reports
 * `{ "dependencies": {} }` with 200. Later phases register their checks at
 * startup — Phase 1 registers `mongo`, Phase 3 registers `rabbitmq` — and the
 * readiness route never has to change:
 *
 *   const dependencies = require('../utils/dependencies');
 *   dependencies.register('mongo', () => mongoose.connection.readyState === 1);
 *
 * A check returns either a boolean or a `{ healthy, status }` object, and may be
 * asynchronous. A check that throws is reported as unhealthy rather than being
 * allowed to crash the readiness probe.
 */

/** @type {Map<string, Function>} */
const checks = new Map();

/**
 * Register a named dependency check. Registering the same name twice replaces
 * the previous check, which keeps hot-reload and test setup predictable.
 *
 * @param {string} name    dependency name as it appears in the /ready response
 * @param {Function} check () => boolean | {healthy, status} | Promise<...>
 */
function register(name, check) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('dependency name must be a non-empty string');
  }
  if (typeof check !== 'function') {
    throw new TypeError(`dependency check for "${name}" must be a function`);
  }
  checks.set(name, check);
}

/** Remove a single registered check. */
function unregister(name) {
  checks.delete(name);
}

/** Remove every registered check. Used by tests. */
function clear() {
  checks.clear();
}

/** Names of everything currently registered. */
function registered() {
  return [...checks.keys()];
}

/**
 * Run every registered check.
 *
 * @returns {Promise<{ready: boolean, dependencies: Record<string, string>}>}
 *          `ready` is true when every check passes (vacuously true when none are
 *          registered). `dependencies` maps each name to a human-readable status.
 */
async function check() {
  const dependencies = {};
  let ready = true;

  for (const [name, fn] of checks) {
    let healthy = false;
    let status;

    try {
      const result = await fn();
      if (typeof result === 'object' && result !== null) {
        healthy = Boolean(result.healthy);
        status = result.status;
      } else {
        healthy = Boolean(result);
      }
    } catch {
      // A check that throws is a failed check, never a failed probe.
      healthy = false;
      status = 'error';
    }

    dependencies[name] = status ?? (healthy ? 'connected' : 'disconnected');
    if (!healthy) {
      ready = false;
    }
  }

  return { ready, dependencies };
}

module.exports = { register, unregister, clear, registered, check };

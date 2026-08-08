'use strict';

const config = require('../config');

/**
 * CORS — API Gateway only.
 *
 * The four backend services deliberately do NOT implement CORS. Nothing but the
 * gateway is ever supposed to call them from a browser, and under Kubernetes
 * they are ClusterIP services with no route from outside the cluster at all.
 * Adding CORS to them would advertise a path that should not exist.
 *
 * Hand-rolled rather than pulled from the `cors` package: the whole behaviour is
 * four response headers and a preflight short-circuit, and Phase 0's dependency
 * budget is deliberately minimal.
 */
function cors(req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-request-id');
  // Without this the browser hides x-request-id from client JavaScript, which
  // would make a response impossible to correlate with a server log.
  res.setHeader('Access-Control-Expose-Headers', 'x-request-id');

  if (config.corsOrigin !== '*') {
    // The response varies by Origin, so caches must not reuse one origin's
    // response for another.
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    // Preflight. Answer it here; there is nothing downstream to consult.
    res.status(204).end();
    return;
  }

  next();
}

module.exports = cors;

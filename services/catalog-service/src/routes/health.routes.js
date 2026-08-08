'use strict';

const express = require('express');

const config = require('../config');
const dependencies = require('../utils/dependencies');

const router = express.Router();

/**
 * GET /health — LIVENESS. "Is this process alive?"
 *
 * Kubernetes restarts the pod when this fails, so it must never check MongoDB,
 * RabbitMQ or any downstream service. If it did, a transient database blip would
 * make Kubernetes kill an otherwise healthy process — and restarting the
 * application does nothing to fix a database that is down. It would turn a brief
 * dependency outage into a simultaneous crash loop across every replica.
 *
 * While the process can answer this request, the answer is 200.
 */
router.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: config.serviceName,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /ready — READINESS. "Can this service serve traffic right now?"
 *
 * Kubernetes removes the pod from the Service's endpoints when this fails, but
 * does not restart it, giving the pod a chance to recover.
 *
 * The dependency list is not written here. It comes from the registry in
 * utils/dependencies.js, which later phases populate at startup — Phase 1 adds
 * `mongo`, Phase 3 adds `rabbitmq` — so this route never needs to change.
 *
 * With an empty registry (Phase 0) the service is vacuously ready: 200 with
 * `dependencies: {}`.
 *
 * The 503 body is deliberately NOT the standard error envelope. It is a
 * successful readiness report whose answer is "no" — a status document, not a
 * failure to answer. Probes read the status code; humans read `dependencies` to
 * see which dependency is at fault.
 */
router.get('/ready', async (req, res, next) => {
  try {
    const { ready, dependencies: statuses } = await dependencies.check();

    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      service: config.serviceName,
      dependencies: statuses,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

'use strict';

const express = require('express');

const healthRoutes = require('./health.routes');

/**
 * Route registry — the single place this service's routers are mounted.
 *
 * src/app.js mounts this one router and knows nothing about individual routes,
 * so later phases add a domain router here without touching the app wiring.
 */
const router = express.Router();

router.use('/', healthRoutes);

module.exports = router;

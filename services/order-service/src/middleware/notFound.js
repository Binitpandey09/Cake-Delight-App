'use strict';

const ApiError = require('../utils/ApiError');

/**
 * Terminal 404 handler for unmatched routes. Registered after all routes and
 * immediately before the error handler.
 *
 * It does not write a response itself — it hands an ApiError to `next()` so the
 * central error handler renders it. That way an unmatched route produces exactly
 * the same body shape, the same logging and the same headers as every other
 * error in the system, with no second code path to keep in sync.
 */
function notFound(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}

module.exports = notFound;

'use strict';

const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');

const { ERROR_CODES } = ApiError;

/**
 * Translate any thrown value into the status code, error code, client-safe
 * message and optional details that the response will carry.
 *
 * Mongoose errors are recognised by `name` rather than by `instanceof`, so this
 * file does not import mongoose. Phase 0 has no database driver installed, and
 * the gateway never will — duck-typing keeps one identical error handler valid
 * in all five services.
 */
function normalise(err) {
  // Errors we raised deliberately. Trusted end to end.
  if (err instanceof ApiError || err?.isApiError === true) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      details: err.details,
    };
  }

  // Mongoose schema validation (Phase 1 onward).
  if (err?.name === 'ValidationError' && err.errors) {
    const details = {};
    for (const [field, fieldError] of Object.entries(err.errors)) {
      details[field] = fieldError.message;
    }
    return {
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: 'Request validation failed',
      details,
    };
  }

  // Mongoose cast failure — a malformed ObjectId reached the query layer.
  if (err?.name === 'CastError') {
    return {
      statusCode: 400,
      code: ERROR_CODES.INVALID_ID_FORMAT,
      message: `'${err.value}' is not a valid ${err.path ?? 'identifier'}`,
    };
  }

  // Joi validation, when a route lets one escape instead of converting it.
  if (err?.isJoi === true) {
    const details = {};
    for (const detail of err.details ?? []) {
      details[detail.path.join('.')] = detail.message;
    }
    return {
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: 'Request validation failed',
      details,
    };
  }

  // express.json() rejections: malformed JSON, or a body over the size limit.
  if (err?.type === 'entity.parse.failed') {
    return {
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: 'Request body is not valid JSON',
    };
  }
  if (err?.type === 'entity.too.large') {
    return {
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
      message: 'Request body exceeds the maximum permitted size',
    };
  }

  // Anything unrecognised. The real message is logged, never returned: an
  // unexpected error's message can carry connection strings, file paths or
  // driver internals, none of which belong in a client response.
  return {
    statusCode: 500,
    code: ERROR_CODES.INTERNAL_ERROR,
    message: 'An unexpected error occurred',
  };
}

/**
 * Central error handler. Must be the last middleware registered, and must keep
 * its four-argument signature — Express identifies error handlers by arity, so
 * dropping the unused `_next` would silently turn this into ordinary middleware.
 */
function errorHandler(err, req, res, _next) {
  const { statusCode, code, message, details } = normalise(err);

  // Log the full error, stack included, correlated with the request id.
  // `req.log` is the pino-http child logger, which already carries the id.
  const log = req.log ?? logger;
  const logPayload = {
    err,
    requestId: req.id,
    statusCode,
    code,
    method: req.method,
    url: req.originalUrl,
  };

  if (statusCode >= 500) {
    log.error(logPayload, `${code}: ${err?.message ?? message}`);
  } else {
    // 4xx is a client mistake, not a service fault. Logging it at error level
    // would make real failures impossible to find.
    log.warn(logPayload, `${code}: ${message}`);
  }

  // The response never contains a stack trace, in any environment. `details` is
  // omitted entirely when there is nothing to add.
  const body = { error: { code, message } };
  if (details !== undefined && Object.keys(details).length > 0) {
    body.error.details = details;
  }

  if (res.headersSent) {
    // The response has already begun streaming; there is no way to replace it
    // with an error body. Destroy the socket so the client sees a truncated
    // response rather than a silently incomplete one.
    res.destroy();
    return;
  }

  res.status(statusCode).json(body);
}

module.exports = errorHandler;

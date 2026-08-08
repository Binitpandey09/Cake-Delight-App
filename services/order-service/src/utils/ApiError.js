'use strict';

/**
 * The shared error-code vocabulary. Every service uses these codes and no others,
 * so a client can branch on `error.code` without knowing which service answered.
 * See docs/conventions.md.
 */
const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  RESOURCE_CONFLICT: 'RESOURCE_CONFLICT',
  INVALID_ID_FORMAT: 'INVALID_ID_FORMAT',
  EMPTY_BASKET: 'EMPTY_BASKET',
  UPSTREAM_TIMEOUT: 'UPSTREAM_TIMEOUT',
  UPSTREAM_UNAVAILABLE: 'UPSTREAM_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

/**
 * An error that carries everything needed to render the standard HTTP error body:
 *
 *   { "error": { "code": "...", "message": "...", "details": { } } }
 *
 * `details` is omitted from the response when empty. The stack is captured for
 * server-side logging and is never serialised into a response.
 */
class ApiError extends Error {
  /**
   * @param {number} statusCode HTTP status code
   * @param {string} code       a value from ERROR_CODES
   * @param {string} message    human-readable, safe to return to the client
   * @param {object} [details]  optional field-level context
   */
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.isApiError = true;

    if (details !== undefined && details !== null && Object.keys(details).length > 0) {
      this.details = details;
    }

    Error.captureStackTrace(this, ApiError);
  }

  /** 400 — request body or query failed validation. */
  static badRequest(message = 'Invalid request', details) {
    return new ApiError(400, ERROR_CODES.VALIDATION_ERROR, message, details);
  }

  /** 400 — a path parameter is not a well-formed identifier. */
  static invalidIdFormat(message = 'Invalid identifier format', details) {
    return new ApiError(400, ERROR_CODES.INVALID_ID_FORMAT, message, details);
  }

  /** 400 — checkout attempted against a basket with no items. */
  static emptyBasket(message = 'Cannot check out an empty basket', details) {
    return new ApiError(400, ERROR_CODES.EMPTY_BASKET, message, details);
  }

  /** 404 — well-formed request, but the resource does not exist. */
  static notFound(message = 'Resource not found', details) {
    return new ApiError(404, ERROR_CODES.RESOURCE_NOT_FOUND, message, details);
  }

  /** 409 — the request conflicts with the current state of the resource. */
  static conflict(message = 'Resource conflict', details) {
    return new ApiError(409, ERROR_CODES.RESOURCE_CONFLICT, message, details);
  }

  /** 503 — a downstream service could not be reached at all. */
  static upstreamUnavailable(message = 'Upstream service unavailable', details) {
    return new ApiError(503, ERROR_CODES.UPSTREAM_UNAVAILABLE, message, details);
  }

  /** 504 — a downstream service did not respond within the timeout. */
  static gatewayTimeout(message = 'Upstream service did not respond in time', details) {
    return new ApiError(504, ERROR_CODES.UPSTREAM_TIMEOUT, message, details);
  }

  /** 500 — unhandled server-side failure. */
  static internal(message = 'An unexpected error occurred', details) {
    return new ApiError(500, ERROR_CODES.INTERNAL_ERROR, message, details);
  }
}

module.exports = ApiError;
module.exports.ERROR_CODES = ERROR_CODES;

'use strict';

const { v4: uuidv4 } = require('uuid');

const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Request-id propagation. Registered first, before the logger, so that every
 * log line for the request — including the request-received line — carries it.
 *
 * Reads `x-request-id` from the incoming request; generates a UUID v4 when the
 * header is absent or blank. The value is attached to `req.id`, echoed on the
 * response, and picked up by pino-http as the log correlation id.
 *
 * Later phases forward this same header on outbound service-to-service calls, so
 * one identifier traces a request across the gateway, the Order Service, the
 * Catalog Service and the notification consumer.
 */
function requestId(req, res, next) {
  const incoming = req.get(REQUEST_ID_HEADER);
  const id = typeof incoming === 'string' && incoming.trim().length > 0 ? incoming.trim() : uuidv4();

  req.id = id;
  res.setHeader(REQUEST_ID_HEADER, id);

  next();
}

module.exports = requestId;
module.exports.REQUEST_ID_HEADER = REQUEST_ID_HEADER;

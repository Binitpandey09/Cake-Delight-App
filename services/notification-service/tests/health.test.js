'use strict';

const express = require('express');
const request = require('supertest');

const app = require('../src/app');
const errorHandler = require('../src/middleware/errorHandler');
const requestId = require('../src/middleware/requestId');
const ApiError = require('../src/utils/ApiError');
const dependencies = require('../src/utils/dependencies');

/**
 * The service name is written out literally rather than read from config. Taking
 * it from config would make the assertion tautological — it would pass even if
 * the service were misconfigured to identify itself as something else.
 */
const SERVICE_NAME = 'notification-service';

/**
 * A throwaway app wired with the SAME shared middleware around a route that
 * fails on purpose. The real app has no failing route and Phase 0 forbids adding
 * one, so this is how the central error handler gets exercised end to end.
 */
function buildFailingApp(error) {
  const failingApp = express();
  failingApp.disable('x-powered-by');
  failingApp.use(requestId);
  failingApp.get('/boom', (req, res, next) => next(error));
  failingApp.use(errorHandler);
  return failingApp;
}

/** Asserts a payload contains no `stack` key at any depth. */
function expectNoStack(body) {
  expect(JSON.stringify(body)).not.toMatch(/"stack"/);
  expect(JSON.stringify(body)).not.toMatch(/at .*\(.*:\d+:\d+\)/);
}

afterEach(() => {
  // The registry is module-level state shared across tests.
  dependencies.clear();
});

describe(`${SERVICE_NAME} — GET /health (liveness)`, () => {
  it('returns 200 with status "ok" and the correct service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe(SERVICE_NAME);
    expect(typeof res.body.uptime).toBe('number');
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
  });

  it('stays 200 when a dependency is absent or failing', async () => {
    // Liveness must never consult a dependency. If it did, a transient database
    // outage would make Kubernetes kill a perfectly healthy process — and
    // restarting the app cannot fix a database that is down.
    dependencies.register('mongo', () => false);
    dependencies.register('rabbitmq', () => {
      throw new Error('broker unreachable');
    });

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe(SERVICE_NAME);
  });

  it('never returns a stack trace', async () => {
    const res = await request(app).get('/health');
    expectNoStack(res.body);
  });
});

describe(`${SERVICE_NAME} — GET /ready (readiness)`, () => {
  it('returns 200 with a dependencies object', async () => {
    const res = await request(app).get('/ready');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.service).toBe(SERVICE_NAME);
    expect(res.body.dependencies).toBeDefined();
    expect(typeof res.body.dependencies).toBe('object');
  });

  it('reports an empty dependencies object in Phase 0', async () => {
    const res = await request(app).get('/ready');

    // Nothing is registered yet: no database, no broker. Later phases register
    // their checks and this becomes { mongo: 'connected', ... }.
    expect(res.body.dependencies).toEqual({});
  });

  it('returns 503 not_ready when a registered dependency is down', async () => {
    dependencies.register('mongo', () => false);

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.dependencies).toEqual({ mongo: 'disconnected' });
  });

  it('treats a dependency check that throws as unhealthy rather than crashing', async () => {
    dependencies.register('rabbitmq', () => {
      throw new Error('broker unreachable');
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body.dependencies).toEqual({ rabbitmq: 'error' });
    expectNoStack(res.body);
  });
});

describe(`${SERVICE_NAME} — unmatched routes`, () => {
  it('returns 404 in the exact shared error shape', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    // toEqual is exact: it proves `details` is omitted and that no extra field
    // (stack, statusCode, name) leaked into the body.
    expect(res.body).toEqual({
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: expect.any(String),
      },
    });
  });

  it('returns 404 for an unmatched route on any HTTP method', async () => {
    const res = await request(app).post('/does-not-exist').send({});

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('never returns a stack trace on a 404', async () => {
    const res = await request(app).get('/does-not-exist');
    expectNoStack(res.body);
  });
});

describe(`${SERVICE_NAME} — central error handler`, () => {
  it('renders a thrown ApiError with its status code and error code', async () => {
    const failingApp = buildFailingApp(ApiError.notFound('Cake not found'));

    const res = await request(failingApp).get('/boom');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'RESOURCE_NOT_FOUND', message: 'Cake not found' },
    });
  });

  it('includes details when the ApiError carries them, and omits them otherwise', async () => {
    const withDetails = buildFailingApp(
      ApiError.badRequest('Invalid query parameters', { minPrice: 'must be a number' }),
    );
    const withoutDetails = buildFailingApp(ApiError.badRequest('Invalid query parameters'));

    const detailed = await request(withDetails).get('/boom');
    const bare = await request(withoutDetails).get('/boom');

    expect(detailed.status).toBe(400);
    expect(detailed.body.error.code).toBe('VALIDATION_ERROR');
    expect(detailed.body.error.details).toEqual({ minPrice: 'must be a number' });

    expect(bare.status).toBe(400);
    expect(bare.body.error).not.toHaveProperty('details');
  });

  it('renders each ApiError static helper with the right status and code', async () => {
    const cases = [
      [ApiError.badRequest('bad'), 400, 'VALIDATION_ERROR'],
      [ApiError.invalidIdFormat('bad id'), 400, 'INVALID_ID_FORMAT'],
      [ApiError.emptyBasket(), 400, 'EMPTY_BASKET'],
      [ApiError.notFound(), 404, 'RESOURCE_NOT_FOUND'],
      [ApiError.conflict(), 409, 'RESOURCE_CONFLICT'],
      [ApiError.upstreamUnavailable(), 503, 'UPSTREAM_UNAVAILABLE'],
      [ApiError.gatewayTimeout(), 504, 'UPSTREAM_TIMEOUT'],
      [ApiError.internal(), 500, 'INTERNAL_ERROR'],
    ];

    for (const [error, status, code] of cases) {
      const res = await request(buildFailingApp(error)).get('/boom');
      expect(res.status).toBe(status);
      expect(res.body.error.code).toBe(code);
    }
  });

  it('falls back to 500 INTERNAL_ERROR for an unrecognised error, leaking nothing', async () => {
    const failingApp = buildFailingApp(
      new Error('mongodb://admin:hunter2@db:27017 connection refused'),
    );

    const res = await request(failingApp).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
    // The original message could carry a connection string, a file path or
    // driver internals. None of it may reach the client.
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2/);
    expect(JSON.stringify(res.body)).not.toMatch(/27017/);
  });

  it('maps a Mongoose-style CastError to 400 INVALID_ID_FORMAT', async () => {
    // Duck-typed exactly as the real driver produces it; mongoose is not a
    // Phase 0 dependency and the gateway will never have it.
    const castError = Object.assign(new Error('Cast to ObjectId failed'), {
      name: 'CastError',
      path: 'cake id',
      value: 'not-an-id',
    });

    const res = await request(buildFailingApp(castError)).get('/boom');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID_FORMAT');
  });

  it('maps a Mongoose-style ValidationError to 400 VALIDATION_ERROR with details', async () => {
    const validationError = Object.assign(new Error('validation failed'), {
      name: 'ValidationError',
      errors: { price: { message: 'price must be at least 0' } },
    });

    const res = await request(buildFailingApp(validationError)).get('/boom');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ price: 'price must be at least 0' });
  });

  it('never returns a stack trace, whatever the error', async () => {
    const responses = await Promise.all([
      request(buildFailingApp(ApiError.notFound('Cake not found'))).get('/boom'),
      request(buildFailingApp(new Error('boom'))).get('/boom'),
    ]);

    for (const res of responses) {
      expectNoStack(res.body);
    }
  });
});

describe(`${SERVICE_NAME} — request id propagation`, () => {
  it('echoes a supplied x-request-id', async () => {
    const res = await request(app).get('/health').set('x-request-id', 'test-123');

    expect(res.headers['x-request-id']).toBe('test-123');
  });

  it('generates a UUID v4 when x-request-id is absent', async () => {
    const res = await request(app).get('/health');

    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('generates an id when the supplied header is blank', async () => {
    const res = await request(app).get('/health').set('x-request-id', '   ');

    expect(res.headers['x-request-id'].trim().length).toBeGreaterThan(0);
    expect(res.headers['x-request-id']).not.toBe('   ');
  });

  it('gives two requests without a header two different ids', async () => {
    const [first, second] = await Promise.all([
      request(app).get('/health'),
      request(app).get('/health'),
    ]);

    expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
  });

  it('echoes the id on an error response too', async () => {
    const res = await request(app).get('/does-not-exist').set('x-request-id', 'test-123');

    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toBe('test-123');
  });
});

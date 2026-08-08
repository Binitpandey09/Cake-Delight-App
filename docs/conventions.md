# Cake Delight — Shared Conventions

**Status:** Frozen specification (Phase 0). Every service implements these identically, and every
later phase builds on them without changing them.

These are not style preferences. Each one exists because a microservice system with five deployables
becomes unmaintainable when each deployable answers the same question differently.

---

## 1. Architectural decision: no shared package

**There is no shared npm package, no monorepo workspace, no npm/yarn/pnpm workspaces, no symlinks and
no `shared/` folder.** Each service is an independent, independently deployable unit with its own
`package.json`, its own `node_modules`, its own `package-lock.json`, and **its own copy** of every
convention file in this document.

The convention files are byte-for-byte identical across the five services:

```
src/middleware/errorHandler.js      src/utils/ApiError.js
src/middleware/notFound.js          src/utils/logger.js
src/middleware/requestId.js         src/utils/dependencies.js
src/routes/index.js                 src/utils/shutdown.js
src/routes/health.routes.js         src/server.js
src/app.js  (four services; the gateway's differs by one line — it adds CORS)
```

**The duplication is intentional.** It is what makes each service independently buildable and
deployable, which is an explicitly graded criterion for this project.

### 1.1 Why not a shared package

A `shared/` package would be the obvious instinct, and it would be wrong here:

- **It breaks the Docker build.** From Phase 7, each service is built from its own directory as the
  build context. A `require('../../shared')` escapes that context, so the image cannot be built
  without either widening the context to the whole repository — which bloats every image and rebuilds
  every service when any file changes — or adding a private registry to publish the shared package to.
- **It re-couples services that are supposed to be independent.** A change to a shared error handler
  would force all five services to be re-tested, re-versioned and redeployed together. That is a
  distributed monolith: the operational cost of microservices with none of the independence.
- **It contradicts the deployment model.** The five services are separately versioned images
  (`cake-catalog:1.0`, `cake-order:1.0`, …) scaled independently. Deployables that must move together
  should not be separate deployables.

### 1.2 The cost, stated honestly

Fixing a bug in `errorHandler.js` means editing five files, not one. That is a real cost, accepted
deliberately. It is bounded — these files are infrastructure that changes rarely, and Phase 0 froze
them before any business logic was written, which is precisely why they can be frozen at all.

The **absolute rule** when a shared file does change: change it in **all five services in the same
commit**. Divergence between services is the failure mode this convention exists to prevent, and it is
far worse than the duplication.

---

## 2. Error response shape

Every error from every service, including the gateway, returns exactly this:

```json
{
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "Cake not found",
    "details": {}
  }
}
```

- `error.code` — a machine-readable value from the vocabulary in section 3. Clients branch on this.
- `error.message` — human-readable, always safe to display.
- `error.details` — optional, field-level context. **Omitted entirely when empty**, never sent as `{}`.

A stack trace is **never** in a response body, in any environment. See section 4.4.

### 2.1 The `ApiError` class

`src/utils/ApiError.js` carries `statusCode`, `code`, `message` and optional `details`.

```js
const ApiError = require('../utils/ApiError');

throw ApiError.notFound('Cake not found');
throw ApiError.badRequest('Invalid query parameters', { minPrice: 'must be a number' });
throw ApiError.emptyBasket();
```

Static helpers, one per common case:

| Helper                              | Status | Code                   |
| ----------------------------------- | ------ | ---------------------- |
| `ApiError.badRequest(msg, details)` | 400    | `VALIDATION_ERROR`     |
| `ApiError.invalidIdFormat(msg)`     | 400    | `INVALID_ID_FORMAT`    |
| `ApiError.emptyBasket(msg)`         | 400    | `EMPTY_BASKET`         |
| `ApiError.notFound(msg)`            | 404    | `RESOURCE_NOT_FOUND`   |
| `ApiError.conflict(msg)`            | 409    | `RESOURCE_CONFLICT`    |
| `ApiError.upstreamUnavailable(msg)` | 503    | `UPSTREAM_UNAVAILABLE` |
| `ApiError.gatewayTimeout(msg)`      | 504    | `UPSTREAM_TIMEOUT`     |
| `ApiError.internal(msg)`            | 500    | `INTERNAL_ERROR`       |

Using a helper rather than `new ApiError(404, 'RESOURCE_NOT_FOUND', …)` is what keeps status codes and
error codes paired consistently across five separately written services.

**In an async route handler, pass errors to `next()`** — a rejected promise thrown out of an async
handler is not caught by Express 5's error pipeline in every case, and an unhandled rejection would
take down the process:

```js
router.get('/cakes/:id', async (req, res, next) => {
  try {
    const cake = await cakeService.findById(req.params.id);
    if (!cake) throw ApiError.notFound('Cake not found');
    res.json(cake);
  } catch (err) {
    next(err);
  }
});
```

---

## 3. Error code vocabulary

Exported as `ApiError.ERROR_CODES`. These codes and no others.

| Code                   | HTTP | When to use                                                      |
| ---------------------- | ---- | ---------------------------------------------------------------- |
| `VALIDATION_ERROR`     | 400  | Request body or query failed schema validation                    |
| `INVALID_ID_FORMAT`    | 400  | A path parameter is not a well-formed identifier                  |
| `EMPTY_BASKET`         | 400  | Checkout attempted with no items in the basket                    |
| `RESOURCE_NOT_FOUND`   | 404  | Well-formed identifier, no such record; also unmatched routes     |
| `RESOURCE_CONFLICT`    | 409  | The request conflicts with current resource state                 |
| `UPSTREAM_TIMEOUT`     | 504  | A downstream service did not respond within the timeout           |
| `UPSTREAM_UNAVAILABLE` | 503  | A downstream service could not be reached at all                  |
| `INTERNAL_ERROR`       | 500  | Unhandled server-side failure                                     |

`RESOURCE_CONFLICT` is an addition to the seven codes originally listed, required by the mandated
`ApiError.conflict()` helper. It is unused in Phase 0.

### 3.1 `INVALID_ID_FORMAT` versus `RESOURCE_NOT_FOUND`

Both are "you asked for something I can't give you", and keeping them apart is deliberate:

- **400 `INVALID_ID_FORMAT`** — the request itself is malformed. `/cakes/abc` can never identify a
  cake. The client has a bug.
- **404 `RESOURCE_NOT_FOUND`** — the request is perfectly well formed, but the record does not exist.
  `/cakes/000000000000000000000000` is a valid ObjectId that happens to match nothing.

Collapsing both into 404 hides client bugs behind a status that looks like normal operation. The
format check runs **before** the database query, so a malformed id never reaches MongoDB.

---

## 4. Central error handler

`src/middleware/errorHandler.js` is the **last** middleware registered in `app.js`.

```js
function errorHandler(err, req, res, _next) { … }
```

The four-argument signature is mandatory. Express identifies error handlers **by arity**, so dropping
the unused `_next` would silently demote this to ordinary middleware and every error would fall
through to Express's default HTML error page — which does leak stack traces. `_next` is underscore-
prefixed to satisfy the `no-unused-vars` ESLint rule, which is configured with
`argsIgnorePattern: '^_'` for exactly this case.

### 4.1 What it recognises

| Input                                  | Result                                 |
| -------------------------------------- | -------------------------------------- |
| `ApiError`                             | Its own `statusCode`, `code`, `message`, `details` |
| Mongoose `ValidationError`             | 400 `VALIDATION_ERROR`, with per-field details |
| Mongoose `CastError`                   | 400 `INVALID_ID_FORMAT`                |
| Joi `ValidationError` (`err.isJoi`)    | 400 `VALIDATION_ERROR`, with per-path details |
| `express.json()` parse failure         | 400 `VALIDATION_ERROR`                 |
| `express.json()` size-limit rejection  | 400 `VALIDATION_ERROR`                 |
| **anything else**                      | **500 `INTERNAL_ERROR`**               |

### 4.2 Mongoose errors are recognised by `name`, not `instanceof`

```js
if (err?.name === 'CastError') { … }
```

Not `err instanceof mongoose.Error.CastError`. Phase 0 has no database driver installed and the
gateway will never have one, so importing mongoose here would break two services. Duck-typing keeps
**one identical error handler** valid in all five — which is the entire point of section 1.

### 4.3 Logging

The full error, stack included, is logged server-side **with the request id**:

```js
const log = req.log ?? logger;   // req.log is the pino-http child logger
log.error({ err, requestId: req.id, statusCode, code, method, url }, message);
```

5xx logs at `error`; **4xx logs at `warn`**. A 404 is a client mistake, not a service fault — logging
it at error level would bury genuine failures under routine noise.

### 4.4 Never leak a stack trace

The response body contains only `code`, `message` and optional `details`. This holds in **every**
environment — there is no `NODE_ENV === 'development'` branch that adds the stack back.

For unrecognised errors the message is replaced with a fixed `'An unexpected error occurred'` rather
than passing `err.message` through. An unexpected error's message routinely carries connection
strings, file paths or driver internals:

```
Error: mongodb://admin:hunter2@db:27017 connection refused
```

Returning that to a client leaks credentials and topology. The real message goes to the logs, where it
belongs. This is asserted directly in `tests/health.test.js`.

### 4.5 `notFound`

`src/middleware/notFound.js` handles unmatched routes. It does not write a response — it hands an
`ApiError` to `next()`:

```js
function notFound(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}
```

So a 404 gets the same body shape, the same logging and the same headers as every other error, with no
second code path to keep in sync.

---

## 5. Logging

`src/utils/logger.js` exports one configured `pino` instance per service.

```js
const logger = pino({
  level: config.logLevel,                       // LOG_LEVEL, default info
  base: { service: config.serviceName },        // on every line
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
});
```

- **Level** comes from `LOG_LEVEL`, default `info`.
- **Service name on every line** via `base`. With five services in one aggregated stream, a log line
  that does not say who wrote it is nearly useless.
- **Level as a name, not a number.** pino emits `30` by default; `"level":"info"` is readable in
  `kubectl logs` with no pretty-printer in the pipeline.
- **ISO-8601 timestamps**, so lines from different pods sort and correlate correctly.

### 5.1 Request logging

`pino-http` in `app.js` logs every request automatically:

```js
app.use(pinoHttp({
  logger,
  genReqId: (req) => req.id,                     // reuse the id from requestId middleware
  customProps: (req) => ({ requestId: req.id }),
  customLogLevel: (req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    if (req.url === '/health' || req.url === '/ready') return 'debug';
    return 'info';
  },
}));
```

`genReqId` returns the id the `requestId` middleware already set, rather than letting pino-http
generate its own — otherwise the id in the logs and the id in the `x-request-id` response header would
be two different values, and correlation would silently fail.

Health probes drop to `debug` because Kubernetes calls `/health` and `/ready` every few seconds per
pod. At `info` they would drown out real traffic entirely.

Inside a request, use `req.log` — it is a child logger already carrying the request id:

```js
req.log.info({ cakeId }, 'cake added to basket');
```

### 5.2 No `console.log`, anywhere

`console` output has no level, no timestamp, no service name and no request id, and cannot be filtered
in aggregation. The `no-console` ESLint rule enforces this.

**One deliberate exception:** `src/config/index.js` writes to `process.stderr` directly when
validation fails. It cannot use the logger, because the logger's own configuration is what just failed
to load. That is a circular dependency, not an oversight.

---

## 6. Request ID propagation

`src/middleware/requestId.js` is registered **first**, before the logger, so that every log line for
the request — including the request-received line — carries the id.

```js
function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  const id = typeof incoming === 'string' && incoming.trim().length > 0 ? incoming.trim() : uuidv4();
  req.id = id;
  res.setHeader('x-request-id', id);
  next();
}
```

- Reads `x-request-id`; generates a **UUID v4** when absent or blank.
- Attaches to `req.id`, sets it on the response, and pino-http picks it up via `genReqId`.

### 6.1 Why it matters

A single customer action — "add to basket" — crosses the gateway, the Order Service, the Catalog
Service and later the notification consumer. Without a shared id, diagnosing a failure means guessing
which log lines across four services belong to the same request, by timestamp. With one, it is a
single filter.

**From Phase 2 onward, every outbound service-to-service call forwards this header**, and the
consumer copies it onto the event so the asynchronous half of the system stays traceable too.

---

## 7. Health endpoints

Two endpoints that look alike and mean entirely different things. Conflating them causes Kubernetes to
kill healthy pods.

### 7.1 `/health` — liveness

**"Is this process alive?"** Failure ⇒ Kubernetes **restarts** the pod.

It **never** checks MongoDB, RabbitMQ or any downstream service. If it did, a transient database blip
would make Kubernetes kill an otherwise healthy process — and restarting the application cannot fix a
database that is down. It would convert a brief dependency outage into a simultaneous crash loop
across every replica.

```json
{ "status": "ok", "service": "catalog-service", "uptime": 42.137, "timestamp": "2026-08-08T10:45:00.000Z" }
```

### 7.2 `/ready` — readiness

**"Can this service serve traffic right now?"** Failure ⇒ Kubernetes removes the pod from the
Service's endpoints but does **not** restart it, giving it a chance to recover.

200 when every registered dependency is connected; **503** when any is not:

```json
{ "status": "ready",     "service": "catalog-service", "dependencies": { "mongo": "connected" } }
{ "status": "not_ready", "service": "catalog-service", "dependencies": { "mongo": "disconnected" } }
```

The 503 body is deliberately **not** the standard error envelope. It is a successful readiness report
whose answer is "no" — a status document, not a failure to answer. Probes read the status code; humans
read `dependencies` to see which dependency is at fault.

### 7.3 The dependency registry

Phase 0 has no dependencies, so `/ready` must not hardcode a list it will acquire later.
`src/utils/dependencies.js` is a registry other modules register named checks into:

```js
// Phase 1, in the Mongo connection module — health.routes.js is never touched
const dependencies = require('../utils/dependencies');
dependencies.register('mongo', () => mongoose.connection.readyState === 1);

// Phase 3, in the RabbitMQ module
dependencies.register('rabbitmq', () => ({
  healthy: channel !== null,
  status: channel ? 'connected' : 'disconnected',
}));
```

The route iterates whatever is registered:

```js
const { ready, dependencies: statuses } = await dependencies.check();
res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', service, dependencies: statuses });
```

With an empty registry the service is **vacuously ready**: 200 with `dependencies: {}`. A check may be
sync or async, may return a boolean or `{ healthy, status }`, and **a check that throws is reported as
unhealthy rather than crashing the probe** — a readiness endpoint that 500s tells Kubernetes nothing
useful.

### 7.4 The API Gateway is a deliberate exception

The gateway's `/health` and `/ready` **do not check any downstream service**, and its registry stays
empty for the whole project.

If gateway readiness depended on the four services, one failing service would mark the gateway
not-ready, Kubernetes would pull it from service, and **all five** services would become unreachable —
including the four that are perfectly healthy. A single Rating Service crash would take down browsing
and checkout. The gateway is ready when the gateway can route; whether a particular upstream answers
is reported per-request as 503 or 504, not as gateway ill-health.

---

## 8. Configuration

`src/config/index.js` loads env vars with `dotenv`, validates them with `joi`, and exports a **frozen**
object.

```js
dotenv.config({ quiet: true });

const schema = Joi.object({
  NODE_ENV:     Joi.string().valid('development', 'test', 'production').default('development'),
  PORT:         Joi.number().port().required(),
  SERVICE_NAME: Joi.string().trim().min(1).required(),
  LOG_LEVEL:    Joi.string().valid(...LOG_LEVELS).default('info'),
  MONGO_URI:    Joi.string().pattern(/^mongodb(\+srv)?:\/\//).optional(),
}).unknown(true);

const { value: env, error } = schema.validate(process.env, { abortEarly: false });
if (error) { /* print every problem, then process.exit(1) */ }

module.exports = Object.freeze({ … });
```

### 8.1 The rules

1. **No other file in the service may read `process.env` directly.** One file is the configuration
   surface, and it is auditable at a glance.
2. **Fail fast and loudly.** A missing or malformed variable prints every problem — `abortEarly:
   false`, so one restart reveals all of them, not the first — and exits with status 1. A service that
   starts misconfigured and fails later, under load, is far harder to diagnose.
3. **The exported object is frozen.** Configuration is read at startup and never mutated.
4. **`.unknown(true)`.** The environment always holds unrelated variables (`PATH`, `HOME`, CI
   injections); rejecting them would make the service unstartable everywhere.
5. **Later-phase variables are `.optional()` now.** `MONGO_URI` and the RabbitMQ settings are
   validated *for shape* but not required, because nothing consumes them yet. Each later phase changes
   `.optional()` to `.required()` — a one-word edit.

### 8.2 Absolute rule: no hardcoded hosts, IPs, ports or `localhost`

**No service source file contains a hostname, IP address, port number or `localhost`.** Everything
comes from configuration. `PORT` and `SERVICE_NAME` are `.required()` with **no default**, precisely
so that no fallback value can hide in the source.

This is what allows the identical image to run under Docker Compose and under Kubernetes with only the
configuration differing, and it is what makes Kubernetes DNS-based service discovery work:

```
local          CATALOG_SERVICE_URL=http://localhost:3001
kubernetes     CATALOG_SERVICE_URL=http://catalog-service:3001
```

Same image, same bytes, different environment. It is also why migrating from one MongoDB instance to
four requires changing four connection strings and zero lines of code.

`bodyLimit: '100kb'` is a constant in the config object rather than an environment variable. It is
neither a host nor a port, so the rule does not apply.

### 8.3 Startup failure output

```
CONFIGURATION ERROR - catalog-service cannot start.

  - PORT is required (catalog-service listens on 3001)

  Every variable this service needs, with safe local defaults, is in
  .env.example next to package.json. To fix this:

      cp .env.example .env      (Windows: copy .env.example .env)
```

The message names the service, lists every problem, and states the fix.

---

## 9. Graceful shutdown

`src/server.js` handles `SIGTERM` and `SIGINT`.

```
signal → stop accepting connections → let in-flight requests finish
       → run shutdown hooks (Mongo, RabbitMQ) → log → exit 0
```

with a **10-second force-exit timeout** if anything hangs.

### 9.1 Why it matters

Kubernetes sends `SIGTERM` on pod termination and waits before `SIGKILL`. Without a handler the
process dies immediately and every in-flight request is dropped. That happens on **every scale-down
and every rolling update**, so it would be a routine source of user-visible errors rather than a rare
one.

### 9.2 Order matters

Stop accepting new connections **first**, let in-flight requests finish, **then** close dependency
connections. Closing MongoDB while a request is still running would fail that request during a
shutdown that was supposed to be graceful.

### 9.3 The shutdown-hook registry

`src/utils/shutdown.js` means `server.js` is written once and never edited again:

```js
const { onShutdown } = require('../utils/shutdown');
onShutdown('mongo', () => mongoose.disconnect());   // Phase 1
onShutdown('rabbitmq', () => channel.close());      // Phase 3
```

Hooks run in **reverse registration order**, so what was opened last is closed first. **One hook
throwing never prevents the others from running** — a failed close must not leak every connection
registered behind it.

The shutdown is also **idempotent**: a second signal while shutting down is logged and ignored, rather
than starting a second concurrent teardown.

---

## 10. App/server split

`src/app.js` builds and exports the configured Express app and **never calls `listen`**.
`src/server.js` imports it and binds the socket.

This separation is what lets Supertest exercise the app in-process:

```js
const app = require('../src/app');
await request(app).get('/health');     // no port bound, no port conflicts
```

Without it, every test run would bind real ports, and Jest running suites in parallel would collide.

### 10.1 Middleware order — keep it exactly

```js
app.use(requestId);                            // 1
app.use(pinoHttp({ … }));                      // 2
app.use(express.json({ limit: config.bodyLimit })); // 3
app.use(cors);                                 // 4  gateway only
app.use(routes);                               // 5
app.use(notFound);                             // 6
app.use(errorHandler);                         // 7  must be last
```

The order is not arbitrary:

1. **`requestId` first** — everything after it, including the logger and every error, needs `req.id`.
   Registered second, the request-received log line would have no id.
2. **Logger second** — so a failure in body parsing is still logged against a request.
3. **Body parsing third** — routes need a parsed body; the size limit caps memory before a large body
   is buffered.
4. **CORS fourth, gateway only** — before the routes, so preflight `OPTIONS` is answered at the
   gateway rather than proxied upstream. The four services deliberately do **not** implement CORS:
   nothing but the gateway should call them from a browser, and under Kubernetes they are ClusterIP
   with no route from outside the cluster.
5. **Routes fifth.**
6. **`notFound` sixth** — reached only when no route matched. Registered earlier, it would swallow
   every request.
7. **`errorHandler` last** — Express only sends an error to handlers registered *after* the middleware
   that raised it. Registered any earlier, errors from later middleware would bypass it entirely and
   hit Express's default handler, which returns HTML **and leaks stack traces**.

---

## 11. Code style

Enforced by ESLint 9 (flat config, `eslint.config.js` at the repository root) and Prettier.

| Setting        | Value                                      |
| -------------- | ------------------------------------------ |
| Indent         | 2 spaces                                   |
| Quotes         | single                                     |
| Semicolons     | yes                                        |
| Trailing comma | where valid                                |
| Print width    | 100                                        |
| Line endings   | LF                                         |
| Module system  | CommonJS (`require` / `module.exports`)    |

Key rules: `no-unused-vars` (error, `^_` exempt), `prefer-const`, `no-var`, `eqeqeq`, `no-console`
(warn).

**One root config governs all five services.** Each service installs its own `eslint`, `prettier` and
`eslint-config-prettier`, and `eslint src tests` walks up the tree to find the root config — so the
rules cannot drift between services while the tooling stays per-service and independently installable.

### 11.1 `require` ordering

Node builtins first, then external packages, then internal modules — one blank line between groups,
alphabetical within each group:

```js
'use strict';

const path = require('node:path');        // 1. builtins, node: prefixed

const express = require('express');       // 2. external
const pinoHttp = require('pino-http');

const config = require('./config');       // 3. internal
const logger = require('./utils/logger');
```

ESLint's `sort-imports` rule only understands ES module `import` declarations, so it cannot mechanically
enforce this for CommonJS `require`. Doing so would need `eslint-plugin-import`, which is outside the
dependency budget Phase 0 sets. **The ordering is therefore a reviewed convention rather than an
automated one** — applied by hand and checked in review.

---

## 12. Testing

Jest + Supertest, in every service, from Phase 0 onward. `tests/health.test.js` is the template every
later suite follows.

- `testEnvironment: 'node'` — no jsdom; these are HTTP services.
- `roots: ['<rootDir>/tests']` — tests live beside the service, never inside `src/`.
- `collectCoverageFrom: ['src/**/*.js']`.
- `setupFiles: ['<rootDir>/tests/setup.env.js']`.

### 12.1 Why tests load `.env.example`

Configuration is mandatory and has no in-source defaults, so `require('../src/app')` would exit the
process if nothing supplied `PORT`. `tests/setup.env.js` loads the **committed** `.env.example` before
any test module is required, so a fresh clone runs `npm test` immediately without anyone creating a
`.env` first. dotenv never overwrites an already-set variable, so a real `.env` or a CI value still
wins. The same file forces `NODE_ENV=test` and `LOG_LEVEL=silent`.

### 12.2 Asserting the service name

`tests/health.test.js` writes the expected service name out literally rather than importing it from
config. Reading it from config would make the assertion tautological — it would pass even if the
service were misconfigured to identify itself as something else.

### 12.3 Testing the error handler with no failing route

The real app has no route that fails on purpose, and Phase 0 forbids adding one. The tests instead
build a throwaway Express app wired with the **same** shared middleware around a route that throws:

```js
function buildFailingApp(error) {
  const failingApp = express();
  failingApp.use(requestId);
  failingApp.get('/boom', (req, res, next) => next(error));
  failingApp.use(errorHandler);
  return failingApp;
}
```

This exercises the real `errorHandler` end to end over real HTTP, without polluting the application.

---

## 13. Quick reference — adding an endpoint in a later phase

1. Add the Mongoose model in `src/models/`, per [`data-model.md`](./data-model.md).
2. Add business logic in `src/services/` — no Express types in here.
3. Add the handler in `src/controllers/`; validate input with Joi; throw `ApiError` on failure;
   `next(err)` from the `catch`.
4. Add the router in `src/routes/`, and mount it in `src/routes/index.js`.
5. Register any new dependency check with `dependencies.register(…)` and any teardown with
   `onShutdown(…)` — never edit `health.routes.js` or `server.js`.
6. Add tests in `tests/`.
7. Document it in [`api-documentation.md`](./api-documentation.md) **first** if it is not already there.

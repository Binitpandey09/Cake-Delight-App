# Cake Delight

A cloud-native microservices application for browsing, ordering and rating cakes.

Customers browse a catalog of cakes, filter it by name, category and price, build a basket, check out,
receive an order confirmation, and rate what they bought. The interesting part is not the shopping —
it is that the work is split across four independently deployable services that communicate in two
deliberately different ways, and that the whole system runs on Kubernetes.

---

## Architecture

### Core services

| Service                  | Responsibility                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------- |
| **Cake Catalog**         | Cake product information: list, detail, and filtering by name, category and price range |
| **Order**                | Basket operations, order totals, checkout, order status; publishes the order completion event |
| **Rating**               | Submit ratings, retrieve ratings per product, calculate average rating                  |
| **Notification**         | Consumes the order completion event, sends confirmation, maintains delivery status      |

### Supporting components

| Component        | Role                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| **API Gateway**  | The single entry point for every client request. Not a fifth core service — the frontend never calls a service directly |
| **Frontend**     | Vanilla HTML/CSS/JS. No framework, no build step, no bundler                              |
| **MongoDB**      | One database per service. No service reads another service's database                     |
| **RabbitMQ**     | Message broker carrying the `order.completed` event                                       |

### Two communication paths, chosen deliberately

```
                          ┌──────────────┐
                          │   Frontend   │
                          └───────┬──────┘
                                  │ /api/*
                          ┌───────▼──────┐
                          │ API Gateway  │  :8080
                          └───┬───┬───┬──┘
             ┌────────────────┘   │   └────────────────┐
             │                    │                    │
      ┌──────▼──────┐      ┌──────▼──────┐      ┌──────▼───────┐
      │   Catalog   │◄─────┤    Order    │      │    Rating    │
      │    :3001    │ REST │    :3002    │      │    :3003     │
      └──────┬──────┘ sync └──────┬──────┘      └──────┬───────┘
             │                    │                    │
        ┌────▼────┐          ┌────▼────┐          ┌────▼────┐
        │catalogdb│          │ orderdb │          │ratingdb │
        └─────────┘          └─────────┘          └─────────┘
                                  │
                                  │ publish  order.completed
                          ┌───────▼────────┐
                          │    RabbitMQ    │  cake-delight.events
                          └───────┬────────┘
                                  │ consume
                          ┌───────▼────────┐      ┌────────────────┐
                          │  Notification  │─────►│ notificationdb │
                          │     :3004      │      └────────────────┘
                          └────────────────┘
```

- **Synchronous REST — Order → Catalog.** When adding an item to a basket, the Order Service fetches
  the cake's name and price. The caller *needs* the answer, so blocking is correct.
- **Asynchronous event — Order → RabbitMQ → Notification.** On checkout, the Order Service publishes
  `order.completed`. The caller does *not* need an answer, so blocking would be wrong: a slow
  Notification Service must never slow down a customer's checkout.

Full detail in [`docs/event-contract.md`](docs/event-contract.md).

---

## Fixed allocations

| Component            | Port          | Image (Phase 7)         | Database         | K8s Service (Phase 8) |
| -------------------- | ------------- | ----------------------- | ---------------- | --------------------- |
| Frontend             | 80            | `cake-frontend:1.0`     | —                | NodePort 30081        |
| API Gateway          | 8080          | `cake-gateway:1.0`      | —                | NodePort 30080        |
| Catalog Service      | 3001          | `cake-catalog:1.0`      | `catalogdb`      | ClusterIP             |
| Order Service        | 3002          | `cake-order:1.0`        | `orderdb`        | ClusterIP             |
| Rating Service       | 3003          | `cake-rating:1.0`       | `ratingdb`       | ClusterIP             |
| Notification Service | 3004          | `cake-notification:1.0` | `notificationdb` | ClusterIP             |
| MongoDB              | 27017         | `mongo:7`               | —                | ClusterIP             |
| RabbitMQ             | 5672 / 15672  | `rabbitmq:3-management` | —                | ClusterIP + NodePort 30672 |

Image and Kubernetes columns are the agreed allocation for later phases. **No Docker or Kubernetes
file exists in the repository yet** — those arrive in Phases 7 and 8.

---

## Prerequisites

| Requirement    | Version   | Needed from |
| -------------- | --------- | ----------- |
| Node.js        | 20 LTS or newer | Phase 0 |
| npm            | 10+       | Phase 0     |
| Git            | any recent | Phase 0    |

**Phase 0 connects to nothing.** No MongoDB, no RabbitMQ, no Docker. Every service starts, serves
`/health` and `/ready`, and passes its tests with nothing else installed.

**Docker Desktop with Kubernetes enabled is required from Phase 7 onward**, along with `kubectl`. It is
not needed before then.

---

## Repository layout

```
cake-delight/
├── .github/workflows/          CI/CD                                (Phase 10)
├── docs/
│   ├── api-documentation.md    every endpoint, request/response, errors
│   ├── data-model.md           collections, fields, indexes, seed data
│   ├── event-contract.md       RabbitMQ topology and event payload
│   └── conventions.md          shared conventions every service implements
├── frontend/                   vanilla HTML/CSS/JS                  (Phase 6)
│   └── assets/
│       ├── cakes/              the ten seed cake images
│       └── fonts/              self-hosted web font
├── k8s/                        Kubernetes manifests                 (Phase 8)
├── scripts/                    build, seed and deploy helpers       (Phases 7-8)
├── services/
│   ├── api-gateway/
│   ├── catalog-service/
│   ├── notification-service/
│   ├── order-service/
│   └── rating-service/
├── .editorconfig
├── .prettierrc
├── eslint.config.js            one flat config governing all services
└── README.md
```

Every service has the same internal structure:

```
services/<service-name>/
├── src/
│   ├── config/index.js         env loading + joi validation; the only file reading process.env
│   ├── controllers/            (Phase 1+)
│   ├── middleware/
│   │   ├── errorHandler.js     central error handler
│   │   ├── notFound.js         404 handler
│   │   └── requestId.js        x-request-id generation and propagation
│   ├── models/                 (Phase 1+)
│   ├── routes/
│   │   ├── index.js            route registry
│   │   └── health.routes.js    /health and /ready
│   ├── services/               (Phase 1+)
│   ├── utils/
│   │   ├── ApiError.js         error class + shared error-code vocabulary
│   │   ├── logger.js           pino instance
│   │   ├── dependencies.js     dependency registry backing /ready
│   │   └── shutdown.js         shutdown-hook registry
│   ├── app.js                  Express app — never calls listen
│   └── server.js               boots the app, graceful shutdown
├── tests/health.test.js
├── .env.example                committed; .env never is
└── package.json
```

**There is no shared package and no monorepo workspace.** Each service is independently installable,
testable and deployable, and carries its own copy of the convention files. The duplication is
deliberate — see [`docs/conventions.md`](docs/conventions.md#1-architectural-decision-no-shared-package).

---

## Running a service locally

Each service is independent. From the repository root:

```bash
cd services/catalog-service

cp .env.example .env       # Windows: copy .env.example .env
npm install
npm start
```

The service refuses to start if a required variable is missing, and tells you which one — configuration
is validated at boot rather than failing later under load.

```bash
npm start           # start the service
npm run dev         # start with --watch, restarts on file change
npm test            # jest
npm run test:coverage
npm run lint
npm run lint:fix
npm run format      # prettier
```

`npm test` works straight after `npm install` with no `.env` present — the test setup loads the
committed `.env.example`.

Repeat for `order-service` (3002), `rating-service` (3003), `notification-service` (3004) and
`api-gateway` (8080). They do not depend on each other in Phase 0 and can be started in any order, or
individually.

### Verifying a service

```bash
curl -i http://localhost:3001/health          # 200, status "ok", correct service name
curl -i http://localhost:3001/ready           # 200, dependencies {} in Phase 0
curl -i http://localhost:3001/does-not-exist  # 404 in the standard error shape
curl -i -H "x-request-id: test-123" http://localhost:3001/health   # echoes test-123
```

---

## API

The complete contract is in [`docs/api-documentation.md`](docs/api-documentation.md). Public surface,
through the gateway:

| Public path (gateway)  | Service              |
| ---------------------- | -------------------- |
| `/api/catalog/*`       | Catalog Service      |
| `/api/basket/*`        | Order Service        |
| `/api/orders/*`        | Order Service        |
| `/api/ratings/*`       | Rating Service       |
| `/api/notifications/*` | Notification Service |

Every service also exposes `GET /health` (liveness) and `GET /ready` (readiness).

---

## Documentation

| Document                                             | Contents                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| [`docs/api-documentation.md`](docs/api-documentation.md) | Every endpoint: params, bodies, responses, error codes, curl examples |
| [`docs/data-model.md`](docs/data-model.md)           | All five collections, indexes, data ownership rules, the ten seed cakes  |
| [`docs/event-contract.md`](docs/event-contract.md)   | RabbitMQ topology, event payload, idempotency, retry and dead-lettering  |
| [`docs/conventions.md`](docs/conventions.md)         | Error shape, logging, request ids, health, config, shutdown, middleware order |

These three contracts were written **before** any implementation, deliberately. They are the frozen
specification that Phases 1–6 implement against.

---

## Phase status

| Phase | Scope                                                             | Status      |
| ----- | ----------------------------------------------------------------- | ----------- |
| **0** | **Contracts and scaffolding — docs, five service skeletons, conventions, tests** | **✅ Complete** |
| 1     | Catalog Service — model, endpoints, filtering, seed data          | ⬜ Pending   |
| 2     | Order Service — basket operations, synchronous Catalog call       | ⬜ Pending   |
| 3     | Order Service — checkout, order history, RabbitMQ publisher       | ⬜ Pending   |
| 4     | Notification Service — RabbitMQ consumer, idempotency, DLQ        | ⬜ Pending   |
| 5     | Rating Service, and API Gateway proxy routing                     | ⬜ Pending   |
| 6     | Frontend — catalog, filters, basket, checkout, rating             | ⬜ Pending   |
| 7     | Docker — Dockerfiles and local compose                            | ⬜ Pending   |
| 8     | Kubernetes — Deployments, Services, ConfigMaps, Secrets           | ⬜ Pending   |
| 9     | *To be defined*                                                   | ⬜ Pending   |
| 10    | CI/CD — GitHub Actions                                            | ⬜ Pending   |
| 11    | *To be defined*                                                   | ⬜ Pending   |

Phases 9 and 11 were not specified when Phase 0 was written and are left undefined rather than
invented.

### What Phase 0 delivered

- Four written contracts in `docs/`, frozen before any implementation
- Five service scaffolds with identical structure and identical convention implementations
- Working `/health` and `/ready` on all five, with a dependency registry later phases extend
- Uniform error handling, structured logging and request-id propagation
- Graceful shutdown with a hook registry
- Jest + Supertest infrastructure — 22 tests per service, 110 in total
- ESLint and Prettier enforced from the first commit

Phase 0 contains **no business logic, no Mongoose model, no database connection and no broker
connection** — by design.

---

## Service discovery

> To be completed in Phase 8.

## Data ownership

Each service owns its own database and no service ever reads or writes another's. Full rules,
including the single-MongoDB-instance deployment concession and what migrating away from it would
cost, are in [`docs/data-model.md`](docs/data-model.md#4-data-ownership).

> Expanded with the deployed topology in Phase 8.

## Design decisions

Phase 0 decisions are recorded in [`docs/conventions.md`](docs/conventions.md).

> Expanded in Phases 1-8 as implementation decisions are made.

## Troubleshooting

> To be completed in Phase 8.

## Known limitations

> To be completed in Phase 11.

## Demo

> To be completed in Phase 11.

---

## Out of scope

Deliberately not built, at any phase: authentication, JWT, user registration, payment gateway, admin
dashboard, inventory or stock decrement, order cancellation, refunds, Elasticsearch, service mesh,
Helm, Terraform, Prometheus, Grafana, distributed tracing, caching layer, rate limiting, API
versioning.

---

## Technology

Node.js 20 · Express · MongoDB (Mongoose) · RabbitMQ (amqplib) · pino · joi · Jest · Supertest ·
ESLint · Prettier · vanilla HTML/CSS/JS · Docker · Kubernetes · GitHub Actions

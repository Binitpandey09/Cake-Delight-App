# Cake Delight — Data Model

**Status:** Frozen specification (Phase 0). Phases 1–4 implement these collections exactly as written here.

This document defines every persisted collection in the Cake Delight system: field names, types,
required flags, constraints, defaults and indexes. It is the authoritative source for the Mongoose
schemas that Phases 1–4 create. No collection, field or index may be added in a later phase without
first being added to this document.

---

## 1. Database allocation

Each microservice owns exactly one database. No service has credentials for, or knowledge of, any
other service's database.

| Service                | Database         | Collections    |
| ---------------------- | ---------------- | -------------- |
| Catalog Service        | `catalogdb`      | `cakes`        |
| Order Service          | `orderdb`        | `baskets`, `orders` |
| Rating Service         | `ratingdb`       | `ratings`      |
| Notification Service   | `notificationdb` | `notifications` |

The API Gateway is stateless and owns no database.

---

## 2. Collections

### 2.1 `Cake` — collection `cakes` (database `catalogdb`, owner: Catalog Service)

| Field         | Type       | Required | Constraints / Default                                     |
| ------------- | ---------- | -------- | --------------------------------------------------------- |
| `_id`         | ObjectId   | auto     | MongoDB primary key                                        |
| `name`        | String     | yes      | trimmed; non-empty                                         |
| `description` | String     | yes      | trimmed; non-empty                                         |
| `category`    | String     | yes      | must be one of the category enum in section 3              |
| `price`       | Number     | yes      | minimum `0`                                                |
| `available`   | Boolean    | no       | default `true`                                             |
| `imageUrl`    | String     | yes      | relative path, form `/assets/cakes/<kebab-case-name>.jpg`  |
| `createdAt`   | Date       | auto     | set on insert                                              |

**Indexes**

| Index                        | Type      | Purpose                                                     |
| ---------------------------- | --------- | ----------------------------------------------------------- |
| `{ category: 1, price: 1 }`  | compound  | Serves category filter, price-range filter, and both combined |
| `{ name: "text" }`           | text      | Serves the `name` search filter on `GET /cakes`             |

The compound index is ordered `category` then `price` deliberately: an equality match on `category`
followed by a range scan on `price` uses the full index. The reverse order would not.

**Notes**

- `imageUrl` is always a **relative** path resolved by the frontend against its own origin. It is
  never an absolute URL and never points at an external host — see
  [`frontend/assets/cakes/README.md`](../frontend/assets/cakes/README.md).
- `available` exists so a cake can be hidden from ordering without deleting the record. It is not
  stock tracking; inventory and stock decrement are explicitly out of scope for this project.

---

### 2.2 `Basket` — collection `baskets` (database `orderdb`, owner: Order Service)

One basket document per user. The basket is a live, mutable working set; it is not order history.

| Field       | Type              | Required | Constraints / Default        |
| ----------- | ----------------- | -------- | ---------------------------- |
| `_id`       | ObjectId          | auto     | MongoDB primary key          |
| `userId`    | String            | yes      | unique across the collection |
| `items`     | Array\<BasketItem\> | yes    | default `[]`                 |
| `updatedAt` | Date              | auto     | refreshed on every write     |

**Embedded document `BasketItem`**

| Field      | Type   | Required | Constraints                                        |
| ---------- | ------ | -------- | -------------------------------------------------- |
| `cakeId`   | String | yes      | the `_id` of a `Cake`, stored as a string          |
| `name`     | String | yes      | denormalised from Catalog at add time              |
| `price`    | Number | yes      | minimum `0`; denormalised from Catalog at add time |
| `quantity` | Number | yes      | integer, minimum `1`                               |
| `subtotal` | Number | yes      | minimum `0`; `price × quantity`, computed server-side |

**Indexes**

| Index                  | Type   | Purpose                                       |
| ---------------------- | ------ | --------------------------------------------- |
| `{ userId: 1 }` unique | unique | One basket per user; makes basket lookup O(1) |

**Notes**

- `name` and `price` are **denormalised copies** taken from the Catalog Service via a synchronous
  REST call at the moment the item is added. This is intentional. The Order Service must never query
  `catalogdb`, and the basket must remain readable even if the Catalog Service is down.
- The consequence is accepted explicitly: if a cake's price changes in the catalog after it was added
  to a basket, the basket keeps the price captured at add time until the item is removed and re-added.
- `subtotal` is stored rather than computed on read so that the persisted document is self-describing.
  It is always recomputed server-side; a client-supplied `subtotal` is ignored.
- The **order total is not stored on the basket.** It is computed on read by `GET /basket/:userId`
  as the sum of the item subtotals. Storing it would create a second source of truth that can drift.

---

### 2.3 `Order` — collection `orders` (database `orderdb`, owner: Order Service)

An immutable record of a completed checkout.

| Field           | Type             | Required | Constraints / Default                     |
| --------------- | ---------------- | -------- | ----------------------------------------- |
| `_id`           | ObjectId         | auto     | MongoDB primary key                       |
| `orderId`       | String           | yes      | unique; UUID v4, generated by the service |
| `userId`        | String           | yes      | —                                         |
| `customerEmail` | String           | yes      | trimmed, lowercased; email format         |
| `items`         | Array\<OrderItem\> | yes    | must contain at least one element         |
| `totalAmount`   | Number           | yes      | minimum `0`; computed server-side         |
| `status`        | String           | yes      | enum `["CONFIRMED"]`, default `"CONFIRMED"` |
| `createdAt`     | Date             | auto     | set on insert                             |
| `updatedAt`     | Date             | auto     | refreshed on every write                  |

**Embedded document `OrderItem`**

| Field      | Type   | Required | Constraints                               |
| ---------- | ------ | -------- | ----------------------------------------- |
| `cakeId`   | String | yes      | the `_id` of a `Cake`, stored as a string |
| `name`     | String | yes      | snapshot at checkout time                 |
| `price`    | Number | yes      | minimum `0`; snapshot at checkout time    |
| `quantity` | Number | yes      | integer, minimum `1`                      |

Note that `OrderItem` has **no `subtotal` field**, unlike `BasketItem`. A basket is a working
document that a UI re-renders on every mutation, so the per-line subtotal is worth persisting. An
order is written once and never recalculated, so `totalAmount` is the only aggregate that matters.

**Indexes**

| Index                   | Type   | Purpose                                    |
| ----------------------- | ------ | ------------------------------------------ |
| `{ orderId: 1 }` unique | unique | Serves `GET /orders/:orderId`; guarantees no duplicate order IDs |
| `{ userId: 1 }`         | single | Serves `GET /orders?userId=`               |

**Notes**

- `status` has a single permitted value, `"CONFIRMED"`. Order cancellation, refunds and payment are
  explicitly out of scope. The field is modelled as an enum rather than a boolean so that adding a
  status later is a schema change and not a data migration.
- `orderId` is a service-generated UUID v4 and is the identifier used in the public API and in the
  `order.completed` event. `_id` is never exposed outside the Order Service.
- `totalAmount` is always recalculated from the server-side basket at checkout. A client-supplied
  total is rejected outright — see [`api-documentation.md`](./api-documentation.md).

---

### 2.4 `Rating` — collection `ratings` (database `ratingdb`, owner: Rating Service)

| Field       | Type     | Required | Constraints / Default                 |
| ----------- | -------- | -------- | ------------------------------------- |
| `_id`       | ObjectId | auto     | MongoDB primary key                   |
| `cakeId`    | String   | yes      | the `_id` of a `Cake`, as a string    |
| `userId`    | String   | yes      | —                                     |
| `rating`    | Number   | yes      | integer, minimum `1`, maximum `5`     |
| `comment`   | String   | no       | trimmed; maximum 500 characters       |
| `createdAt` | Date     | auto     | set on insert                         |

**Indexes**

| Index           | Type   | Purpose                                                              |
| --------------- | ------ | -------------------------------------------------------------------- |
| `{ cakeId: 1 }` | single | Serves both `GET /ratings/cake/:cakeId` and the average aggregation |

**Notes**

- `rating` must be a whole number. `4.5` is rejected with `VALIDATION_ERROR`, not rounded.
- There is deliberately **no unique index on `{ cakeId, userId }`**. The problem statement asks only
  that a customer can rate a purchased cake; it does not require one-rating-per-user-per-cake, and
  enforcing it would require an ownership check that has no authentication to build on. A user may
  therefore submit more than one rating for the same cake, and every rating counts toward the average.
- The Rating Service does **not** verify that `cakeId` exists in the catalog. Doing so would add a
  synchronous dependency on the Catalog Service to a write path that does not need one. The problem
  statement specifies exactly one synchronous inter-service call (Order → Catalog), and this is not it.
- The average is **computed on demand** with a MongoDB aggregation; it is not stored on the `Cake`
  document. A stored average would mean the Rating Service writing into `catalogdb`, which the data
  ownership rule in section 4 forbids absolutely.

---

### 2.5 `Notification` — collection `notifications` (database `notificationdb`, owner: Notification Service)

| Field            | Type     | Required | Constraints / Default                       |
| ---------------- | -------- | -------- | ------------------------------------------- |
| `_id`            | ObjectId | auto     | MongoDB primary key                         |
| `eventId`        | String   | yes      | unique; copied from the consumed event      |
| `orderId`        | String   | yes      | copied from the consumed event              |
| `userId`         | String   | yes      | copied from the consumed event              |
| `channel`        | String   | yes      | enum `["IN_APP"]`, default `"IN_APP"`       |
| `message`        | String   | yes      | human-readable confirmation text            |
| `deliveryStatus` | String   | yes      | enum `["SENT", "FAILED"]`                   |
| `attempts`       | Number   | no       | default `0`                                 |
| `sentAt`         | Date     | no       | set when `deliveryStatus` becomes `"SENT"`  |

**Indexes**

| Index                   | Type   | Purpose                                                  |
| ----------------------- | ------ | -------------------------------------------------------- |
| `{ eventId: 1 }` unique | unique | **Idempotency guard** — see below                        |
| `{ orderId: 1 }`        | single | Serves `GET /notifications/order/:orderId`               |
| `{ userId: 1 }`         | single | Serves `GET /notifications?userId=`                      |

**Notes**

- The unique index on `eventId` is the **idempotency mechanism**, not merely a constraint. RabbitMQ
  guarantees at-least-once delivery, so the same event can legitimately arrive twice. The insert of a
  redelivered event fails with a duplicate-key error, which the consumer treats as "already handled":
  it acknowledges the message and creates no second notification. See
  [`event-contract.md`](./event-contract.md).
- `channel` is fixed to `"IN_APP"`. No email or SMS provider is integrated; "sending" means recording
  a delivered in-app notification that `GET /notifications?userId=` returns. This keeps the
  deliverable self-contained and runnable with no internet access or third-party credentials.
- `deliveryStatus` has no `"PENDING"` value. A notification document is only written after the
  delivery attempt resolves, so it is `"SENT"` or `"FAILED"` from birth.
- `attempts` records how many delivery attempts the event required. It is incremented on redelivery
  and is what the max-3-attempts rule in the event contract is measured against.

---

## 3. Category enum (fixed)

`Cake.category` accepts exactly these four values and no others. They are case-sensitive.

```
"Classic"
"Chocolate"
"Cheesecake"
"Cupcake"
```

Any other value is rejected with `VALIDATION_ERROR` (400). The same list backs the category filter
dropdown the frontend builds in Phase 6.

---

## 4. Data ownership

This section is a hard architectural rule, not a guideline.

1. **Each service owns its own database.** `catalogdb` belongs to the Catalog Service, `orderdb` to
   the Order Service, `ratingdb` to the Rating Service, `notificationdb` to the Notification Service.
2. **No service ever reads or writes another service's database.** There is no exception, not for
   reporting, not for convenience, not for a "quick lookup".
3. **There are no shared collections and no cross-database queries.** No `$lookup` across databases,
   no joins, no aggregation spanning two services' data.
4. **Data is exchanged only via REST calls or events.** The two permitted paths are:
   - Synchronous REST: Order Service → Catalog Service, to fetch a cake's name and price when adding
     it to a basket.
   - Asynchronous event: Order Service → RabbitMQ → Notification Service, on order completion.
5. **Denormalisation is the accepted cost.** Because the Order Service cannot join to `catalogdb`, it
   copies `name` and `price` into the basket and order documents. This is deliberate: an order must
   remain a faithful record of what was bought at the price paid, even if the catalog later changes.

### 4.1 Deployment concession: one MongoDB instance, four databases

The deployment created in Phases 7–8 runs a **single MongoDB instance hosting four separate
databases**, rather than four independent MongoDB instances. This is a resource concession for local
single-node clusters — Docker Desktop's Kubernetes on a laptop cannot comfortably run four database
pods alongside the application, RabbitMQ and the frontend.

The concession is confined to infrastructure. It does not weaken the ownership rule above: each
service still connects only to its own database, using only its own connection string, and the rules
in section 4 are enforced in application code exactly as if the databases were on four separate hosts.

**Migrating to four independent MongoDB instances requires changing four connection strings and zero
lines of application code.** Each service reads its database location from a single environment
variable (`MONGO_URI`), so the migration is:

```
catalog-service       MONGO_URI=mongodb://mongo-catalog:27017/catalogdb
order-service         MONGO_URI=mongodb://mongo-order:27017/orderdb
rating-service        MONGO_URI=mongodb://mongo-rating:27017/ratingdb
notification-service  MONGO_URI=mongodb://mongo-notification:27017/notificationdb
```

No source file contains a hostname, port or database name, so nothing else changes. This is the
practical payoff of the no-hardcoded-hosts rule in [`conventions.md`](./conventions.md).

---

## 5. Seed data — the 10 cakes

Phase 1 inserts exactly these ten documents into `catalogdb.cakes`. The seed is **idempotent**:
re-running it must not create duplicates.

The set is deliberately spread across four categories with prices from 12.00 to 34.00, so that
filtering by category and by price range produces visibly different, non-trivial result sets during
the demo.

| #   | name                          | category   | price | imageUrl                                       |
| --- | ----------------------------- | ---------- | ----- | ---------------------------------------------- |
| 1   | Classic Vanilla Sponge        | Classic    | 18.50 | `/assets/cakes/classic-vanilla-sponge.jpg`     |
| 2   | Victoria Sponge               | Classic    | 21.75 | `/assets/cakes/victoria-sponge.jpg`            |
| 3   | Red Velvet Delight            | Classic    | 26.00 | `/assets/cakes/red-velvet-delight.jpg`         |
| 4   | Double Chocolate Fudge        | Chocolate  | 29.50 | `/assets/cakes/double-chocolate-fudge.jpg`     |
| 5   | Dark Chocolate Orange         | Chocolate  | 31.25 | `/assets/cakes/dark-chocolate-orange.jpg`      |
| 6   | Belgian Chocolate Truffle     | Chocolate  | 34.00 | `/assets/cakes/belgian-chocolate-truffle.jpg`  |
| 7   | Strawberry Swirl Cheesecake   | Cheesecake | 24.99 | `/assets/cakes/strawberry-swirl-cheesecake.jpg`|
| 8   | New York Cheesecake           | Cheesecake | 27.00 | `/assets/cakes/new-york-cheesecake.jpg`        |
| 9   | Lemon Blueberry Cupcakes      | Cupcake    | 12.00 | `/assets/cakes/lemon-blueberry-cupcakes.jpg`   |
| 10  | Salted Caramel Cupcakes       | Cupcake    | 14.50 | `/assets/cakes/salted-caramel-cupcakes.jpg`    |

**Descriptions** (used verbatim by the Phase 1 seed):

| #   | description                                                                          |
| --- | ------------------------------------------------------------------------------------ |
| 1   | Light vanilla sponge layered with vanilla buttercream and a dusting of icing sugar.  |
| 2   | Two golden sponge layers filled with strawberry preserve and fresh whipped cream.    |
| 3   | Deep red cocoa sponge with tangy cream cheese frosting and velvet crumb decoration.  |
| 4   | Rich chocolate sponge soaked in fudge syrup and finished with dark chocolate ganache.|
| 5   | Dark chocolate sponge infused with candied orange peel and a bittersweet glaze.      |
| 6   | Belgian couverture chocolate mousse over a brownie base, dusted with cocoa truffle.  |
| 7   | Baked vanilla cheesecake rippled with strawberry coulis on a buttery biscuit base.   |
| 8   | Dense baked cheesecake with a golden crust, made the traditional New York way.       |
| 9   | Box of six lemon cupcakes studded with blueberries and topped with citrus frosting.  |
| 10  | Box of six salted caramel cupcakes with caramel buttercream and a sea salt finish.   |

All ten are seeded with `available: true`.

### 5.1 Verification value of this spread

| Filter                                | Expected result count |
| ------------------------------------- | --------------------- |
| no filter                             | 10                    |
| `category=Chocolate`                  | 3                     |
| `category=Cupcake`                    | 2                     |
| `minPrice=20&maxPrice=30`             | 4 (#2, #3, #4, #8 — 21.75, 26.00, 29.50, 27.00) |
| `category=Chocolate&minPrice=30`      | 2 (#5, #6)            |
| `name=chocolate`                      | 2 (#4, #6)            |

The last two rows are the ones that matter: they prove filters combine, and that the text filter and
the category filter are genuinely different things.

### 5.2 Price units

Prices are stored as plain `Number` values in major currency units with two decimal places of
significance. The system does not model a currency code; the frontend renders a single currency
symbol chosen in Phase 6. Storing money as a `Number` is acceptable here because no arithmetic beyond
addition and multiplication by a small integer quantity is performed, and every total is recomputed
server-side from the stored unit prices rather than accumulated over time.

---

## 6. Conventions applied to every collection

- **Timestamps.** `createdAt` / `updatedAt` are managed by Mongoose (`{ timestamps: true }`) where
  both are present. `Cake` and `Rating` need only `createdAt`.
- **Identifiers crossing a service boundary are Strings, not ObjectIds.** `cakeId` inside `orderdb`
  and `ratingdb` is a string, because those services must not depend on the Catalog Service's choice
  of primary key type. Only a service's own `_id` is an ObjectId.
- **No cascading deletes.** Deleting a cake does not delete its ratings; the collections are in
  different databases owned by different services and no such operation is possible or permitted.
- **Validation happens twice, deliberately.** Joi validates the request payload at the edge, producing
  `VALIDATION_ERROR` (400); the Mongoose schema validates again at the persistence boundary. The Joi
  layer gives good error messages, the Mongoose layer guarantees nothing malformed reaches the
  database regardless of which code path wrote it.

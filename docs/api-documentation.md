# Cake Delight — API Documentation

**Status:** Frozen specification (Phase 0). Phases 1–5 implement these endpoints exactly as written
here. Any change to a request or response shape must be made in this document first.

---

## 1. Conventions that apply to every endpoint

### 1.1 Base URLs

| Context                    | Base URL                                              |
| -------------------------- | ----------------------------------------------------- |
| Frontend → API Gateway     | `/api` (same origin as the frontend)                  |
| Direct to a service (dev)  | `http://<host>:<service port>` — see the port table below |

The frontend **only ever calls the API Gateway**. Direct service URLs appear in this document solely
so that a developer can exercise a single service in isolation.

| Service              | Port |
| -------------------- | ---- |
| API Gateway          | 8080 |
| Catalog Service      | 3001 |
| Order Service        | 3002 |
| Rating Service       | 3003 |
| Notification Service | 3004 |

### 1.2 Content type

All request and response bodies are `application/json; charset=utf-8`. Requests with a body must send
`Content-Type: application/json`. The JSON body size limit is **100 kb**; exceeding it returns 400
`VALIDATION_ERROR`.

### 1.3 Request tracing

Every request accepts an optional `x-request-id` header. If absent, the receiving service generates a
UUID v4. The value is **always echoed in the response** as `x-request-id` and appears in every server
log line for that request. Later phases forward the header on outbound service-to-service calls, so
one identifier traces a request across the gateway, the Order Service, the Catalog Service and the
notification consumer.

### 1.4 Error response shape

**Every** error from **every** service, including the gateway, has exactly this shape:

```json
{
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "Cake not found",
    "details": {}
  }
}
```

`details` is optional and is omitted entirely when there is nothing to add. A stack trace is **never**
included in a response body, in any environment. The full error, including the stack, is logged
server-side against the request id.

### 1.5 Error code vocabulary

| Code                   | HTTP | Meaning                                                       |
| ---------------------- | ---- | ------------------------------------------------------------- |
| `VALIDATION_ERROR`     | 400  | Request body or query failed schema validation                |
| `INVALID_ID_FORMAT`    | 400  | A path parameter is not a well-formed identifier              |
| `EMPTY_BASKET`         | 400  | Checkout attempted with no items in the basket                |
| `RESOURCE_NOT_FOUND`   | 404  | Well-formed identifier, but no such record; also unmatched routes |
| `UPSTREAM_TIMEOUT`     | 504  | A downstream service did not respond within the timeout       |
| `UPSTREAM_UNAVAILABLE` | 503  | A downstream service could not be reached at all              |
| `INTERNAL_ERROR`       | 500  | Unhandled server-side failure                                 |

### 1.6 Pagination

Endpoints that return collections accept `page` (default `1`, minimum `1`) and `limit` (default `12`,
minimum `1`, maximum `50`). Paginated responses are wrapped:

```json
{
  "data": [],
  "pagination": { "page": 1, "limit": 12, "total": 10, "totalPages": 1 }
}
```

Non-paginated collection endpoints return a bare JSON array.

---

## 2. Catalog Service — port 3001

### 2.1 `GET /cakes` — list and filter cakes

Returns cakes matching every supplied filter. **All filters combine in a single request**; supplying
`name`, `category`, `minPrice` and `maxPrice` together applies all four as a logical AND. This is the
core requirement of the catalog service and is not satisfied by supporting the filters individually.

**Query parameters** — all optional.

| Parameter  | Type    | Constraints                       | Behaviour                                         |
| ---------- | ------- | --------------------------------- | ------------------------------------------------- |
| `name`     | string  | 1–100 chars                       | Case-insensitive partial match on cake name       |
| `category` | string  | one of the category enum          | Exact match                                       |
| `minPrice` | number  | ≥ 0                               | Inclusive lower bound on `price`                  |
| `maxPrice` | number  | ≥ 0, and ≥ `minPrice` when both given | Inclusive upper bound on `price`              |
| `page`     | integer | ≥ 1, default `1`                  | Page number                                       |
| `limit`    | integer | 1–50, default `12`                | Page size                                         |

The category enum is `Classic`, `Chocolate`, `Cheesecake`, `Cupcake` — see
[`data-model.md`](./data-model.md#3-category-enum-fixed).

**Success — 200**

```json
{
  "data": [
    {
      "id": "665f1a2b3c4d5e6f70819200",
      "name": "Double Chocolate Fudge",
      "description": "Rich chocolate sponge soaked in fudge syrup and finished with dark chocolate ganache.",
      "category": "Chocolate",
      "price": 29.5,
      "available": true,
      "imageUrl": "/assets/cakes/double-chocolate-fudge.jpg",
      "createdAt": "2026-08-08T10:15:00.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 12, "total": 1, "totalPages": 1 }
}
```

An empty result set is **200 with `"data": []`**, never 404. "No cakes match this filter" is a
successful query with zero rows, not a missing resource.

**Errors**

| Status | Code               | Cause                                                                 |
| ------ | ------------------ | --------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR` | Unknown category, non-numeric price, `minPrice > maxPrice`, `limit > 50` |
| 500    | `INTERNAL_ERROR`   | Unhandled failure                                                      |

```
400 example
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid query parameters",
    "details": { "minPrice": "minPrice must be less than or equal to maxPrice" }
  }
}
```

**curl**

```bash
# all filters combined
curl -i "http://localhost:3001/cakes?name=chocolate&category=Chocolate&minPrice=25&maxPrice=35&page=1&limit=12"

# via the gateway
curl -i "http://localhost:8080/api/catalog/cakes?category=Cupcake"
```

---

### 2.2 `GET /cakes/:id` — cake detail

**Path parameters**

| Parameter | Type   | Constraints                        |
| --------- | ------ | ---------------------------------- |
| `id`      | string | 24-character hexadecimal ObjectId  |

**Success — 200**

```json
{
  "id": "665f1a2b3c4d5e6f70819200",
  "name": "Double Chocolate Fudge",
  "description": "Rich chocolate sponge soaked in fudge syrup and finished with dark chocolate ganache.",
  "category": "Chocolate",
  "price": 29.5,
  "available": true,
  "imageUrl": "/assets/cakes/double-chocolate-fudge.jpg",
  "createdAt": "2026-08-08T10:15:00.000Z"
}
```

**Errors — the two failure modes are deliberately distinct**

| Status | Code                 | Cause                                                              |
| ------ | -------------------- | ------------------------------------------------------------------ |
| 400    | `INVALID_ID_FORMAT`  | `id` is not a well-formed ObjectId (e.g. `abc`, `123`)             |
| 404    | `RESOURCE_NOT_FOUND` | `id` is well-formed but no cake has it                             |
| 500    | `INTERNAL_ERROR`     | Unhandled failure                                                  |

This distinction is required, not cosmetic. `400` means "your request was malformed, fix the client";
`404` means "your request was fine, the thing does not exist". Returning 404 for both would hide
client bugs. The format check happens **before** the database query, so a malformed id never reaches
MongoDB.

```
400                                          404
{                                            {
  "error": {                                   "error": {
    "code": "INVALID_ID_FORMAT",                 "code": "RESOURCE_NOT_FOUND",
    "message": "'abc' is not a valid cake id"    "message": "Cake not found"
  }                                            }
}                                            }
```

**curl**

```bash
curl -i http://localhost:3001/cakes/665f1a2b3c4d5e6f70819200   # 200
curl -i http://localhost:3001/cakes/not-an-id                   # 400 INVALID_ID_FORMAT
curl -i http://localhost:3001/cakes/000000000000000000000000    # 404 RESOURCE_NOT_FOUND
```

---

### 2.3 `POST /cakes` — create a cake (seed / administrative use only)

This endpoint exists so the Phase 1 seed script and manual testing can insert catalog data. There is
no admin dashboard and the frontend never calls it.

**Request body**

| Field         | Type    | Required | Constraints                                |
| ------------- | ------- | -------- | ------------------------------------------ |
| `name`        | string  | yes      | 1–120 chars, trimmed                       |
| `description` | string  | yes      | 1–500 chars, trimmed                       |
| `category`    | string  | yes      | one of the category enum                   |
| `price`       | number  | yes      | ≥ 0                                        |
| `imageUrl`    | string  | yes      | relative path `/assets/cakes/<name>.jpg`   |
| `available`   | boolean | no       | default `true`                             |

```json
{
  "name": "Double Chocolate Fudge",
  "description": "Rich chocolate sponge soaked in fudge syrup and finished with dark chocolate ganache.",
  "category": "Chocolate",
  "price": 29.5,
  "imageUrl": "/assets/cakes/double-chocolate-fudge.jpg"
}
```

**Success — 201**, body is the created cake in the same shape as `GET /cakes/:id`, plus a
`Location: /cakes/<id>` header.

**Errors**

| Status | Code               | Cause                                              |
| ------ | ------------------ | -------------------------------------------------- |
| 400    | `VALIDATION_ERROR` | Missing required field, bad category, negative price |
| 500    | `INTERNAL_ERROR`   | Unhandled failure                                  |

**curl**

```bash
curl -i -X POST http://localhost:3001/cakes \
  -H "Content-Type: application/json" \
  -d '{"name":"Double Chocolate Fudge","description":"Rich chocolate sponge.","category":"Chocolate","price":29.50,"imageUrl":"/assets/cakes/double-chocolate-fudge.jpg"}'
```

---

## 3. Order Service — port 3002

### 3.1 `GET /basket/:userId` — read the basket

Returns the user's basket with **each item's subtotal and the calculated order total**. The client
never computes money.

**Path parameters**

| Parameter | Type   | Constraints        |
| --------- | ------ | ------------------ |
| `userId`  | string | 1–64 chars, non-empty |

**Success — 200**

```json
{
  "userId": "demo-user",
  "items": [
    {
      "cakeId": "665f1a2b3c4d5e6f70819200",
      "name": "Double Chocolate Fudge",
      "price": 29.5,
      "quantity": 2,
      "subtotal": 59.0
    },
    {
      "cakeId": "665f1a2b3c4d5e6f70819205",
      "name": "Lemon Blueberry Cupcakes",
      "price": 12.0,
      "quantity": 1,
      "subtotal": 12.0
    }
  ],
  "itemCount": 3,
  "totalAmount": 71.0,
  "updatedAt": "2026-08-08T10:20:00.000Z"
}
```

- `subtotal` = `price × quantity`, per line.
- `totalAmount` = sum of all `subtotal` values, computed server-side on every read.
- `itemCount` = sum of all `quantity` values (3 above: 2 + 1), not the number of lines.

A user with no basket gets **200 with an empty basket**, not 404:

```json
{ "userId": "new-user", "items": [], "itemCount": 0, "totalAmount": 0, "updatedAt": null }
```

An empty basket is a valid state for any user, so there is no missing resource to report.

**Errors**

| Status | Code               | Cause                     |
| ------ | ------------------ | ------------------------- |
| 400    | `VALIDATION_ERROR` | `userId` empty or too long |
| 500    | `INTERNAL_ERROR`   | Unhandled failure         |

**curl**

```bash
curl -i http://localhost:3002/basket/demo-user
curl -i http://localhost:8080/api/basket/demo-user
```

---

### 3.2 `POST /basket/:userId/items` — add an item

**This is the synchronous inter-service call.** The Order Service calls
`GET {CATALOG_SERVICE_URL}/cakes/:cakeId` to fetch the cake's `name` and `price`, then stores those
values on the basket line. The client supplies only `cakeId` and `quantity`; a client-supplied name or
price is ignored.

If the item is already in the basket, the quantity is **added to** the existing line rather than
creating a duplicate line.

**Path parameters:** `userId` — as above.

**Request body**

| Field      | Type    | Required | Constraints                       |
| ---------- | ------- | -------- | --------------------------------- |
| `cakeId`   | string  | yes      | 24-character hexadecimal ObjectId |
| `quantity` | integer | yes      | 1–99                              |

```json
{ "cakeId": "665f1a2b3c4d5e6f70819200", "quantity": 2 }
```

**Success — 200**, body is the full updated basket in the `GET /basket/:userId` shape.

**Errors**

| Status | Code                   | Cause                                                          |
| ------ | ---------------------- | -------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`     | Missing `cakeId`, `quantity` < 1, non-integer quantity          |
| 400    | `INVALID_ID_FORMAT`    | `cakeId` is not a well-formed ObjectId                          |
| 404    | `RESOURCE_NOT_FOUND`   | Catalog Service returned 404 — no such cake                     |
| 503    | `UPSTREAM_UNAVAILABLE` | Catalog Service unreachable after `HTTP_MAX_RETRIES` attempts   |
| 504    | `UPSTREAM_TIMEOUT`     | Catalog Service did not respond within `HTTP_TIMEOUT_MS`        |
| 500    | `INTERNAL_ERROR`       | Unhandled failure                                               |

The 404 is **translated, not proxied**: the Order Service receives a 404 from the Catalog Service and
returns its own 404 `RESOURCE_NOT_FOUND` with a message in its own vocabulary. A client never sees a
raw upstream error body.

**curl**

```bash
curl -i -X POST http://localhost:3002/basket/demo-user/items \
  -H "Content-Type: application/json" \
  -d '{"cakeId":"665f1a2b3c4d5e6f70819200","quantity":2}'
```

---

### 3.3 `PUT /basket/:userId/items/:cakeId` — change an item's quantity

Sets the line quantity to an absolute value; it does not increment.

**Path parameters:** `userId`, and `cakeId` (24-character hexadecimal ObjectId).

**Request body**

| Field      | Type    | Required | Constraints |
| ---------- | ------- | -------- | ----------- |
| `quantity` | integer | yes      | 1–99        |

```json
{ "quantity": 5 }
```

To remove a line, call `DELETE`. `quantity: 0` is rejected with `VALIDATION_ERROR` rather than being
silently treated as a delete, so that "set to zero" can never be an accidental destructive operation.

**Success — 200**, the full updated basket.

**Errors**

| Status | Code                 | Cause                                                   |
| ------ | -------------------- | ------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`   | Missing quantity, `quantity` < 1 or > 99, non-integer   |
| 400    | `INVALID_ID_FORMAT`  | `cakeId` malformed                                      |
| 404    | `RESOURCE_NOT_FOUND` | No basket for the user, or that cake is not in the basket |
| 500    | `INTERNAL_ERROR`     | Unhandled failure                                       |

No call to the Catalog Service is made — `name` and `price` are already on the line, and the price
captured at add time is deliberately preserved.

**curl**

```bash
curl -i -X PUT http://localhost:3002/basket/demo-user/items/665f1a2b3c4d5e6f70819200 \
  -H "Content-Type: application/json" -d '{"quantity":5}'
```

---

### 3.4 `DELETE /basket/:userId/items/:cakeId` — remove one item

**Success — 200**, the full updated basket (which may now be empty).

**Errors**

| Status | Code                 | Cause                                                   |
| ------ | -------------------- | ------------------------------------------------------- |
| 400    | `INVALID_ID_FORMAT`  | `cakeId` malformed                                      |
| 404    | `RESOURCE_NOT_FOUND` | No basket for the user, or that cake is not in the basket |
| 500    | `INTERNAL_ERROR`     | Unhandled failure                                       |

Removing a line that is not present is a 404 rather than a silent success, so the UI can tell the
difference between "removed" and "was never there".

**curl**

```bash
curl -i -X DELETE http://localhost:3002/basket/demo-user/items/665f1a2b3c4d5e6f70819200
```

---

### 3.5 `DELETE /basket/:userId` — empty the basket

Removes every line. The basket document itself is retained with `items: []`.

**Success — 200**

```json
{ "userId": "demo-user", "items": [], "itemCount": 0, "totalAmount": 0, "updatedAt": "2026-08-08T10:25:00.000Z" }
```

Clearing a basket that is already empty, or that never existed, is **also 200**. The operation is
idempotent: the requested end state is "this basket is empty", and that state holds either way.

**Errors**

| Status | Code               | Cause              |
| ------ | ------------------ | ------------------ |
| 400    | `VALIDATION_ERROR` | `userId` invalid   |
| 500    | `INTERNAL_ERROR`   | Unhandled failure  |

**curl**

```bash
curl -i -X DELETE http://localhost:3002/basket/demo-user
```

---

### 3.6 `POST /orders/checkout` — convert the basket into an order

The pivotal write in the system. On success it: creates an `Order`, empties the basket, and publishes
the `order.completed` event to RabbitMQ — see [`event-contract.md`](./event-contract.md).

**Request body**

| Field           | Type   | Required | Constraints              |
| --------------- | ------ | -------- | ------------------------ |
| `userId`        | string | yes      | 1–64 chars               |
| `customerEmail` | string | yes      | valid email address      |

```json
{ "userId": "demo-user", "customerEmail": "customer@example.com" }
```

**The request body contains no items, no prices and no total.** The server reads the basket it holds
for `userId` and **recalculates `totalAmount` server-side from the stored unit prices**. A client
cannot influence what it is charged. Any extra field in the body — `totalAmount`, `items`, `price` —
is rejected with `VALIDATION_ERROR` rather than ignored, so a client that believes it is setting the
price is told plainly that it is not.

**Success — 201**

```json
{
  "orderId": "3f1c9d84-4c2f-4a6f-9f0e-2b1a7c8d5e60",
  "userId": "demo-user",
  "customerEmail": "customer@example.com",
  "items": [
    { "cakeId": "665f1a2b3c4d5e6f70819200", "name": "Double Chocolate Fudge", "price": 29.5, "quantity": 2 },
    { "cakeId": "665f1a2b3c4d5e6f70819205", "name": "Lemon Blueberry Cupcakes", "price": 12.0, "quantity": 1 }
  ],
  "totalAmount": 71.0,
  "status": "CONFIRMED",
  "createdAt": "2026-08-08T10:30:00.000Z"
}
```

**Errors**

| Status | Code               | Cause                                                            |
| ------ | ------------------ | ---------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR` | Missing or malformed `userId` / `customerEmail`, or an unexpected field |
| 400    | `EMPTY_BASKET`     | The basket has no items — checkout is refused                    |
| 500    | `INTERNAL_ERROR`   | Unhandled failure                                                |

```
400 EMPTY_BASKET
{
  "error": {
    "code": "EMPTY_BASKET",
    "message": "Cannot check out an empty basket"
  }
}
```

**Event publishing failure does not fail the order.** The order is already committed to `orderdb`
when the event is published. If RabbitMQ is unavailable, the response is still 201 — the customer's
order exists — and the publish failure is logged at `error` level. Returning 500 would tell the
customer their order failed when it did not. The trade-off is accepted and recorded here: a lost
publish means a missing confirmation notification, not a lost order.

**curl**

```bash
curl -i -X POST http://localhost:3002/orders/checkout \
  -H "Content-Type: application/json" \
  -d '{"userId":"demo-user","customerEmail":"customer@example.com"}'
```

---

### 3.7 `GET /orders/:orderId` — order detail

**Path parameters**

| Parameter | Type   | Constraints |
| --------- | ------ | ----------- |
| `orderId` | string | UUID v4     |

**Success — 200**, same shape as the checkout 201 body.

**Errors**

| Status | Code                 | Cause                                     |
| ------ | -------------------- | ----------------------------------------- |
| 400    | `INVALID_ID_FORMAT`  | `orderId` is not a well-formed UUID v4    |
| 404    | `RESOURCE_NOT_FOUND` | Well-formed UUID, but no such order       |
| 500    | `INTERNAL_ERROR`     | Unhandled failure                         |

The same 400-versus-404 distinction as `GET /cakes/:id` applies, for the same reason.

**curl**

```bash
curl -i http://localhost:3002/orders/3f1c9d84-4c2f-4a6f-9f0e-2b1a7c8d5e60
```

---

### 3.8 `GET /orders?userId=` — order history

**Query parameters**

| Parameter | Type    | Required | Constraints        |
| --------- | ------- | -------- | ------------------ |
| `userId`  | string  | **yes**  | 1–64 chars         |
| `page`    | integer | no       | ≥ 1, default `1`   |
| `limit`   | integer | no       | 1–50, default `12` |

`userId` is mandatory. Without it the endpoint would return every order in the system, which is not a
capability this application has any use for. Omitting it is 400 `VALIDATION_ERROR`.

**Success — 200**, paginated envelope, orders sorted newest first.

```json
{
  "data": [ { "orderId": "…", "userId": "demo-user", "totalAmount": 71.0, "status": "CONFIRMED", "createdAt": "…", "items": [] } ],
  "pagination": { "page": 1, "limit": 12, "total": 1, "totalPages": 1 }
}
```

A user with no orders receives 200 with `"data": []`.

**Errors**

| Status | Code               | Cause                          |
| ------ | ------------------ | ------------------------------ |
| 400    | `VALIDATION_ERROR` | `userId` missing or malformed  |
| 500    | `INTERNAL_ERROR`   | Unhandled failure              |

**curl**

```bash
curl -i "http://localhost:3002/orders?userId=demo-user"
```

---

## 4. Rating Service — port 3003

### 4.1 `POST /ratings` — submit a rating

**Request body**

| Field     | Type    | Required | Constraints                            |
| --------- | ------- | -------- | -------------------------------------- |
| `cakeId`  | string  | yes      | 24-character hexadecimal ObjectId      |
| `userId`  | string  | yes      | 1–64 chars                             |
| `rating`  | integer | yes      | 1–5 inclusive, whole numbers only      |
| `comment` | string  | no       | ≤ 500 chars, trimmed                   |

```json
{ "cakeId": "665f1a2b3c4d5e6f70819200", "userId": "demo-user", "rating": 5, "comment": "Excellent." }
```

**Success — 201**

```json
{
  "id": "665f9e0a1b2c3d4e5f607181",
  "cakeId": "665f1a2b3c4d5e6f70819200",
  "userId": "demo-user",
  "rating": 5,
  "comment": "Excellent.",
  "createdAt": "2026-08-08T10:40:00.000Z"
}
```

**Errors**

| Status | Code                | Cause                                                       |
| ------ | ------------------- | ----------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`  | `rating` outside 1–5, non-integer (`4.5`), comment too long |
| 400    | `INVALID_ID_FORMAT` | `cakeId` is not a well-formed ObjectId                      |
| 500    | `INTERNAL_ERROR`    | Unhandled failure                                           |

`rating: 4.5` is **rejected, not rounded** — silently altering submitted data is worse than refusing it.

The Rating Service does not call the Catalog Service to confirm the cake exists; see the rationale in
[`data-model.md`](./data-model.md#24-rating--collection-ratings-database-ratingdb-owner-rating-service).

**curl**

```bash
curl -i -X POST http://localhost:3003/ratings \
  -H "Content-Type: application/json" \
  -d '{"cakeId":"665f1a2b3c4d5e6f70819200","userId":"demo-user","rating":5,"comment":"Excellent."}'
```

---

### 4.2 `GET /ratings/cake/:cakeId` — all ratings for a cake

**Path parameters:** `cakeId` — 24-character hexadecimal ObjectId.

**Query parameters:** `page` (default `1`), `limit` (default `12`, max `50`).

**Success — 200**, newest first.

```json
{
  "data": [
    { "id": "665f9e0a1b2c3d4e5f607181", "cakeId": "665f1a2b3c4d5e6f70819200", "userId": "demo-user", "rating": 5, "comment": "Excellent.", "createdAt": "2026-08-08T10:40:00.000Z" }
  ],
  "pagination": { "page": 1, "limit": 12, "total": 1, "totalPages": 1 }
}
```

A cake with no ratings returns 200 with `"data": []`.

**Errors**

| Status | Code                | Cause                    |
| ------ | ------------------- | ------------------------ |
| 400    | `INVALID_ID_FORMAT` | `cakeId` malformed       |
| 500    | `INTERNAL_ERROR`    | Unhandled failure        |

**curl**

```bash
curl -i http://localhost:3003/ratings/cake/665f1a2b3c4d5e6f70819200
```

---

### 4.3 `GET /ratings/cake/:cakeId/average` — average rating

**Success — 200**

```json
{ "cakeId": "665f1a2b3c4d5e6f70819200", "average": 4.3, "count": 3 }
```

`average` is rounded to one decimal place. `count` is the number of ratings the average is over.

**When a cake has no ratings this endpoint returns 200 with zeroes — it must NOT return 404:**

```json
{ "cakeId": "665f1a2b3c4d5e6f70819200", "average": 0, "count": 0 }
```

This is a deliberate contract decision. Every cake tile in the frontend requests its average; if an
unrated cake produced a 404, every catalog page would emit console errors and the UI would have to
treat a normal state as an error case. "This cake has no ratings yet" is successfully computed
information, and `count: 0` expresses it unambiguously — a client can distinguish "no ratings" from
"average happens to be 0" because a real average is never below 1.

**Errors**

| Status | Code                | Cause                    |
| ------ | ------------------- | ------------------------ |
| 400    | `INVALID_ID_FORMAT` | `cakeId` malformed       |
| 500    | `INTERNAL_ERROR`    | Unhandled failure        |

**curl**

```bash
curl -i http://localhost:3003/ratings/cake/665f1a2b3c4d5e6f70819200/average
```

---

## 5. Notification Service — port 3004

Both endpoints are read-only. Notifications are created by the RabbitMQ consumer, never by an HTTP
request — there is no `POST /notifications`.

### 5.1 `GET /notifications?userId=`

**Query parameters**

| Parameter | Type    | Required | Constraints        |
| --------- | ------- | -------- | ------------------ |
| `userId`  | string  | **yes**  | 1–64 chars         |
| `page`    | integer | no       | ≥ 1, default `1`   |
| `limit`   | integer | no       | 1–50, default `12` |

**Success — 200**, newest first.

```json
{
  "data": [
    {
      "id": "665fa1b2c3d4e5f607182930",
      "eventId": "9c1e7b52-0f43-4c8a-b6d1-7e2f3a4b5c6d",
      "orderId": "3f1c9d84-4c2f-4a6f-9f0e-2b1a7c8d5e60",
      "userId": "demo-user",
      "channel": "IN_APP",
      "message": "Your order 3f1c9d84 is confirmed. Total: 71.00. Thank you for choosing Cake Delight!",
      "deliveryStatus": "SENT",
      "attempts": 1,
      "sentAt": "2026-08-08T10:30:01.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 12, "total": 1, "totalPages": 1 }
}
```

**Errors**

| Status | Code               | Cause                         |
| ------ | ------------------ | ----------------------------- |
| 400    | `VALIDATION_ERROR` | `userId` missing or malformed |
| 500    | `INTERNAL_ERROR`   | Unhandled failure             |

**curl**

```bash
curl -i "http://localhost:3004/notifications?userId=demo-user"
```

---

### 5.2 `GET /notifications/order/:orderId`

Returns every notification generated for one order — normally exactly one.

**Path parameters:** `orderId` — UUID v4.

**Success — 200**, a bare array (not paginated; the set is bounded and tiny).

```json
[
  { "id": "665fa1b2c3d4e5f607182930", "eventId": "…", "orderId": "…", "userId": "demo-user", "channel": "IN_APP", "message": "…", "deliveryStatus": "SENT", "attempts": 1, "sentAt": "…" }
]
```

An order with no notification yet returns 200 with `[]`. The event is asynchronous, so a brief window
in which the order exists and the notification does not is **normal**, not an error.

**Errors**

| Status | Code                | Cause                    |
| ------ | ------------------- | ------------------------ |
| 400    | `INVALID_ID_FORMAT` | `orderId` is not a UUID v4 |
| 500    | `INTERNAL_ERROR`    | Unhandled failure        |

**curl**

```bash
curl -i http://localhost:3004/notifications/order/3f1c9d84-4c2f-4a6f-9f0e-2b1a7c8d5e60
```

---

## 6. Health endpoints — every service, including the gateway

These two endpoints look similar and mean completely different things. Conflating them causes
Kubernetes to kill healthy pods.

### 6.1 `GET /health` — liveness

**"Is this process alive?"** Kubernetes restarts the pod when this fails.

It **never** checks MongoDB, RabbitMQ, or any downstream service. If it did, a transient database blip
would make Kubernetes kill an otherwise perfectly healthy process — and restarting the application
does nothing to fix a database that is down. It would convert a brief dependency outage into a crash
loop across every replica simultaneously.

**Success — always 200 while the process is running**

```json
{
  "status": "ok",
  "service": "catalog-service",
  "uptime": 42.137,
  "timestamp": "2026-08-08T10:45:00.000Z"
}
```

| Field       | Type   | Description                                  |
| ----------- | ------ | -------------------------------------------- |
| `status`    | string | Always `"ok"`                                |
| `service`   | string | The service's configured `SERVICE_NAME`      |
| `uptime`    | number | Seconds since process start, fractional      |
| `timestamp` | string | ISO-8601 time the response was generated     |

**curl**

```bash
curl -i http://localhost:3001/health
```

---

### 6.2 `GET /ready` — readiness

**"Can this service serve traffic right now?"** Kubernetes removes the pod from the Service's
endpoints when this fails, but does **not** restart it. The pod is given the chance to recover.

**Success — 200 when every registered dependency is connected**

```json
{
  "status": "ready",
  "service": "catalog-service",
  "dependencies": { "mongo": "connected" }
}
```

**Failure — 503 when any dependency is not**

```json
{
  "status": "not_ready",
  "service": "catalog-service",
  "dependencies": { "mongo": "disconnected" }
}
```

Note that 503 here is **not** wrapped in the standard error envelope. It is a successful readiness
report whose answer is "no" — a status document, not a failure to answer. Kubernetes probes read the
status code; humans and the demo read the `dependencies` object to see *which* dependency is at fault.

**In Phase 0 no dependencies exist**, so every service returns:

```json
{ "status": "ready", "service": "catalog-service", "dependencies": {} }
```

This is driven by a **dependency registry**: modules register named check functions into it, and the
route iterates whatever is registered. Phase 1 registers `mongo`, Phase 3 registers `rabbitmq`, and
neither phase edits the route file. See [`conventions.md`](./conventions.md).

**curl**

```bash
curl -i http://localhost:3001/ready
```

---

### 6.3 The API Gateway is a deliberate exception

The gateway's `/health` and `/ready` **do not check any downstream service**. The gateway has no
dependency registry entries and its `/ready` reports `dependencies: {}` for the whole project.

If the gateway's readiness depended on the four services, one failing service would mark the gateway
not-ready, Kubernetes would pull it out of service, and **all five** services would become
unreachable — including the four that are perfectly healthy. A single Rating Service crash would take
down browsing and checkout. The gateway is ready when the gateway itself can route; whether a
particular upstream answers is reported per-request as 503 or 504, not as gateway ill-health.

---

## 7. API Gateway route mapping — port 8080

The gateway is the **single entry point**. The frontend never calls a service directly, and in the
Kubernetes deployment the four services are `ClusterIP` and are not reachable from outside the cluster
at all.

| Public path (gateway)  | Forwarded to             | Environment variable        |
| ---------------------- | ------------------------ | --------------------------- |
| `/api/catalog/*`       | Catalog Service          | `CATALOG_SERVICE_URL`       |
| `/api/basket/*`        | Order Service            | `ORDER_SERVICE_URL`         |
| `/api/orders/*`        | Order Service            | `ORDER_SERVICE_URL`         |
| `/api/ratings/*`       | Rating Service           | `RATING_SERVICE_URL`        |
| `/api/notifications/*` | Notification Service     | `NOTIFICATION_SERVICE_URL`  |

### 7.1 Path rewriting — note the asymmetry

The five prefixes do **not** rewrite uniformly, and this is intentional. `catalog` is a *service*
name; `basket`, `orders`, `ratings` and `notifications` are *resource* names that already exist in
their services' paths.

| Prefix                 | Rewrite rule              | Example                                                        |
| ---------------------- | ------------------------- | -------------------------------------------------------------- |
| `/api/catalog/*`       | strip `/api/catalog`      | `/api/catalog/cakes?category=Cupcake` → `/cakes?category=Cupcake` |
| `/api/basket/*`        | strip `/api`              | `/api/basket/demo-user` → `/basket/demo-user`                   |
| `/api/orders/*`        | strip `/api`              | `/api/orders/checkout` → `/orders/checkout`                     |
| `/api/ratings/*`       | strip `/api`              | `/api/ratings/cake/665f…/average` → `/ratings/cake/665f…/average` |
| `/api/notifications/*` | strip `/api`              | `/api/notifications?userId=demo-user` → `/notifications?userId=demo-user` |

Query strings, request bodies, methods and the `x-request-id` header are forwarded unchanged.

### 7.2 Gateway behaviour

- **Timeout.** An upstream that does not respond within `PROXY_TIMEOUT_MS` (default 5000) produces
  **504 `UPSTREAM_TIMEOUT` in the standard error shape** — the gateway never returns an empty body,
  an HTML error page, or a raw proxy error.

  ```json
  {
    "error": {
      "code": "UPSTREAM_TIMEOUT",
      "message": "Upstream service did not respond in time",
      "details": { "service": "catalog-service" }
    }
  }
  ```

- **Unreachable upstream.** A connection refused or DNS failure produces **503 `UPSTREAM_UNAVAILABLE`**
  in the same shape.
- **Unmatched path.** A request to the gateway that matches no prefix returns **404
  `RESOURCE_NOT_FOUND`** from the gateway's own `notFound` middleware.
- **Pass-through.** Any other status the upstream returns — 200, 201, 400, 404, 500 — is forwarded to
  the client unchanged, body included. Upstream errors already conform to the shared error shape, so
  the client sees one consistent contract regardless of which service answered.
- **CORS.** Allowed origin comes from `CORS_ORIGIN` (default `*` for local development). CORS is
  applied **only at the gateway**; the individual services do not implement it, because nothing but
  the gateway is ever supposed to call them from a browser.
- **Request id.** If the incoming request has no `x-request-id`, the gateway generates one and
  forwards it, so the identifier that reaches the services is the same one returned to the client.

### 7.3 Gateway curl examples

```bash
curl -i "http://localhost:8080/api/catalog/cakes?category=Chocolate&minPrice=30"
curl -i  http://localhost:8080/api/basket/demo-user
curl -i -X POST http://localhost:8080/api/orders/checkout \
  -H "Content-Type: application/json" \
  -d '{"userId":"demo-user","customerEmail":"customer@example.com"}'
curl -i  http://localhost:8080/api/ratings/cake/665f1a2b3c4d5e6f70819200/average
curl -i "http://localhost:8080/api/notifications?userId=demo-user"
curl -i  http://localhost:8080/health
```

---

## 8. Endpoint summary

| Method | Path                                  | Service      | Success | Notable errors                        |
| ------ | ------------------------------------- | ------------ | ------- | ------------------------------------- |
| GET    | `/cakes`                              | Catalog      | 200     | 400                                   |
| GET    | `/cakes/:id`                          | Catalog      | 200     | 400 format · 404 not found            |
| POST   | `/cakes`                              | Catalog      | 201     | 400                                   |
| GET    | `/basket/:userId`                     | Order        | 200     | 400                                   |
| POST   | `/basket/:userId/items`               | Order        | 200     | 400 · 404 · 503 · 504                 |
| PUT    | `/basket/:userId/items/:cakeId`       | Order        | 200     | 400 · 404                             |
| DELETE | `/basket/:userId/items/:cakeId`       | Order        | 200     | 400 · 404                             |
| DELETE | `/basket/:userId`                     | Order        | 200     | 400                                   |
| POST   | `/orders/checkout`                    | Order        | 201     | 400 · 400 `EMPTY_BASKET`              |
| GET    | `/orders/:orderId`                    | Order        | 200     | 400 format · 404 not found            |
| GET    | `/orders?userId=`                     | Order        | 200     | 400                                   |
| POST   | `/ratings`                            | Rating       | 201     | 400                                   |
| GET    | `/ratings/cake/:cakeId`               | Rating       | 200     | 400                                   |
| GET    | `/ratings/cake/:cakeId/average`       | Rating       | 200     | 400 — **never 404**                   |
| GET    | `/notifications?userId=`              | Notification | 200     | 400                                   |
| GET    | `/notifications/order/:orderId`       | Notification | 200     | 400                                   |
| GET    | `/health`                             | all          | 200     | —                                     |
| GET    | `/ready`                              | all          | 200/503 | —                                     |

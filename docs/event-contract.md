# Cake Delight — Event Contract

**Status:** Frozen specification (Phase 0). Phase 3 implements the publisher, Phase 4 the consumer.

This document defines the single asynchronous integration in the system: the Order Service notifies
the Notification Service that an order has completed, via RabbitMQ. Neither service knows the other
exists. The Order Service publishes to an exchange; the Notification Service consumes from a queue.

---

## 1. Why this path is asynchronous

The system has exactly two inter-service communication paths, chosen deliberately for contrast:

| Path                            | Style        | Why                                                                 |
| ------------------------------- | ------------ | ------------------------------------------------------------------- |
| Order → Catalog (add to basket) | Synchronous REST | The caller **needs the answer** — it cannot build a basket line without the cake's name and price. Blocking is correct. |
| Order → Notification (checkout) | Asynchronous event | The caller **does not need an answer**. Whether a confirmation was recorded has no bearing on whether the order is valid. Blocking would be wrong. |

If checkout called the Notification Service synchronously, a slow or crashed Notification Service
would slow down or fail customer checkouts — coupling the most important write in the system to the
least important one. With an event, the Notification Service can be down for ten minutes, restart, and
drain the queue; no customer notices anything except a delayed confirmation.

---

## 2. Broker topology

| Setting        | Value                                                  |
| -------------- | ------------------------------------------------------ |
| Broker         | RabbitMQ 3 (`rabbitmq:3-management`)                   |
| AMQP port      | 5672                                                   |
| Management UI  | 15672                                                  |
| Client library | `amqplib`                                              |
| Exchange       | `cake-delight.events` — type `topic`, `durable: true`  |
| Routing key    | `order.completed`                                      |
| Queue          | `notification.order-completed` — `durable: true`       |
| Binding        | `notification.order-completed` ← `cake-delight.events` on `order.completed` |
| Dead-letter exchange | `cake-delight.dlx` — type `topic`, `durable: true` |
| Dead-letter queue    | `notification.order-completed.dlq` — `durable: true` |
| DLQ binding    | `notification.order-completed.dlq` ← `cake-delight.dlx` on `order.completed` |

```
                          routing key: order.completed
  ┌───────────────┐   publish    ┌──────────────────────┐   bind    ┌──────────────────────────────┐
  │ Order Service │ ───────────► │ cake-delight.events  │ ────────► │ notification.order-completed │
  │  (publisher)  │              │   topic · durable    │           │           durable            │
  └───────────────┘              └──────────────────────┘           └───────────────┬──────────────┘
                                                                                    │ consume
                                                                                    │ prefetch 1
                                                                                    │ manual ack
                                                                                    ▼
                                                                     ┌──────────────────────────────┐
                                                                     │    Notification Service      │
                                                                     │        (consumer)            │
                                                                     └───────────────┬──────────────┘
                                                                                     │ nack after 3 attempts
                                                                                     ▼
  ┌──────────────────────────────────┐   bind    ┌──────────────────┐
  │ notification.order-completed.dlq │ ◄──────── │ cake-delight.dlx │
  │             durable              │           │  topic · durable │
  └──────────────────────────────────┘           └──────────────────┘
```

### 2.1 Why these choices

- **Topic exchange, not direct or fanout.** A topic exchange lets later event types (`order.*`,
  `rating.*`) be added with new routing keys and new queues, without touching the publisher's exchange
  or the existing consumer. A fanout exchange would deliver every event to every queue; a direct
  exchange would not support pattern-based subscription.
- **Durable exchange, durable queue, persistent messages.** All three are required together. A durable
  queue on a non-durable exchange, or durable topology carrying transient messages, still loses
  messages on broker restart. All three set means a broker restart loses nothing that was accepted.
- **Both the publisher and the consumer assert the full topology on connect.** Exchange, queue,
  bindings, DLX and DLQ are declared idempotently by whichever service connects first. Neither depends
  on the other having started, and neither depends on manual broker configuration. Startup order does
  not matter.

---

## 3. Publisher — Order Service

| Setting             | Value                                                       |
| ------------------- | ----------------------------------------------------------- |
| Publishes when      | `POST /orders/checkout` has **successfully committed** the order to `orderdb` |
| Exchange            | `RABBITMQ_EXCHANGE` (`cake-delight.events`)                 |
| Routing key         | `RABBITMQ_ROUTING_KEY` (`order.completed`)                  |
| `deliveryMode`      | `2` (persistent) — the message survives a broker restart     |
| `contentType`       | `application/json`                                          |
| `messageId`         | the event's `eventId`                                       |
| `timestamp`         | publish time, epoch seconds                                 |
| `appId`             | `order-service`                                             |

### 3.1 Ordering — commit first, then publish

The order is written to MongoDB **before** the event is published. Never the reverse.

Publishing first would risk announcing an order that then failed to save — the customer would receive
a confirmation for an order that does not exist, which is unrecoverable. Committing first risks the
opposite: a saved order whose event was lost, meaning a missing confirmation. That failure is visible,
bounded and repairable; the other is not.

### 3.2 A failed publish does not fail the checkout

If the publish throws, or RabbitMQ is unreachable, `POST /orders/checkout` still returns **201**. The
order exists and the customer is correctly told so. The failure is logged at `error` level with the
`orderId`, the `eventId` and the request id.

This is a consciously accepted trade-off, recorded here rather than discovered later: **the system
guarantees the order, and makes a best effort at the notification.** Telling a customer their order
failed because a notification broker hiccuped would be a worse outcome than a missing confirmation
email.

---

## 4. Consumer — Notification Service

| Setting              | Value                                                            |
| -------------------- | ---------------------------------------------------------------- |
| Queue                | `RABBITMQ_QUEUE` (`notification.order-completed`)                |
| Prefetch             | `1`                                                              |
| Acknowledgement      | **Manual** (`noAck: false`)                                      |
| Ack on               | Notification persisted, **or** duplicate detected, **or** payload permanently invalid |
| Nack + requeue on    | Transient failure (e.g. MongoDB unavailable), while attempts remain |
| Nack without requeue | Attempt count reached `MAX_DELIVERY_ATTEMPTS` → message routed to the DLQ |

### 4.1 Why prefetch 1 and manual ack

**Prefetch 1** means the broker hands the consumer one message and will not send another until that
one is acknowledged. Each event writes to the database, so unbounded in-flight messages would let a
burst of checkouts overwhelm MongoDB. It also makes the retry accounting straightforward: at most one
message is in flight per consumer at any moment.

**Manual acknowledgement** means the message is removed from the queue only after the notification has
actually been persisted. With automatic acknowledgement, RabbitMQ deletes the message the instant it
is delivered — a consumer that crashes mid-write would silently lose the event, and the customer would
never be notified. Manual ack converts a crash into a redelivery instead of a loss.

---

## 5. Delivery semantics and idempotency

**Delivery is at-least-once.** A message may be delivered more than once: the consumer can crash
between writing to MongoDB and sending the ack, the connection can drop, or a nack can requeue a
message whose side effect had already been applied.

**The consumer MUST therefore be idempotent on `eventId`.** Processing the same event twice must
produce exactly one notification.

### 5.1 How idempotency is enforced

The `notifications` collection has a **unique index on `eventId`**
(see [`data-model.md`](./data-model.md#25-notification--collection-notifications-database-notificationdb-owner-notification-service)).
The consumer inserts a notification carrying the event's `eventId`:

- **Insert succeeds** → this event is new. Deliver the notification, set `deliveryStatus`, ack.
- **Insert fails with duplicate key (MongoDB error `11000`)** → this event was already processed.
  Create nothing, log at `info` level, and **ack**. The redelivery is absorbed silently.

The guard is the database's unique index, not an application-level "check then insert". A check
followed by an insert has a race window between the two operations, in which two concurrent
redeliveries can both pass the check and both insert. A unique index has no such window — the database
decides, atomically, and exactly one insert wins.

Acking a duplicate is correct, not a workaround: the message's purpose is "ensure a notification
exists for this event", and that condition is already satisfied.

---

## 6. Retry policy and the dead-letter path

| Rule                | Value                                                        |
| ------------------- | ------------------------------------------------------------ |
| Maximum attempts    | `MAX_DELIVERY_ATTEMPTS` = **3**                              |
| Attempts counted by | `attempts` on the notification document, and the `x-death` header RabbitMQ maintains on redelivery |
| After 3 attempts    | `nack(msg, false, false)` → the message is dead-lettered to `cake-delight.dlx` → `notification.order-completed.dlq` |

### 6.1 Which failures retry, and which do not

| Failure                                            | Action                                   | Why |
| -------------------------------------------------- | ---------------------------------------- | --- |
| MongoDB unavailable, connection reset, timeout      | nack **with** requeue (attempts permitting) | Transient. The next attempt may well succeed. |
| Payload is not valid JSON, or fails schema validation | nack **without** requeue → straight to DLQ, no retries | Permanent. A malformed message will fail identically forever; retrying it three times just delays the inevitable and blocks the queue. |
| Duplicate `eventId`                                 | **ack**                                   | Not a failure at all — see section 5.1. |
| Attempts exhausted                                  | nack without requeue → DLQ                | Give up cleanly rather than loop forever. |

### 6.2 Why a dead-letter queue at all

Without a DLQ, a message that always fails and is always requeued becomes a **poison message**: it
returns to the head of the queue, fails again, and blocks every subsequent event indefinitely. One bad
message would stop all notifications for all customers.

The DLQ makes the failure bounded and inspectable. Failing messages are parked in
`notification.order-completed.dlq`, the main queue keeps flowing, and the parked messages can be read
in the RabbitMQ management UI at port 15672 to diagnose exactly what went wrong. **Nothing is
discarded** — an event that cannot be processed is preserved rather than dropped.

The DLQ has no consumer. Draining it is a manual operational action, which is the correct default: a
message reached the DLQ precisely because automatic handling had already failed.

---

## 7. Event payload

### 7.1 Envelope

Every event has the same envelope. The envelope is metadata about the event; `data` is the domain
payload.

```json
{
  "eventId": "9c1e7b52-0f43-4c8a-b6d1-7e2f3a4b5c6d",
  "eventType": "order.completed",
  "version": "1.0",
  "occurredAt": "2026-08-08T10:30:00.000Z",
  "data": {
    "orderId": "3f1c9d84-4c2f-4a6f-9f0e-2b1a7c8d5e60",
    "userId": "demo-user",
    "customerEmail": "customer@example.com",
    "items": [
      {
        "cakeId": "665f1a2b3c4d5e6f70819200",
        "name": "Double Chocolate Fudge",
        "price": 29.5,
        "quantity": 2
      },
      {
        "cakeId": "665f1a2b3c4d5e6f70819205",
        "name": "Lemon Blueberry Cupcakes",
        "price": 12.0,
        "quantity": 1
      }
    ],
    "totalAmount": 71.0,
    "status": "CONFIRMED"
  }
}
```

### 7.2 Envelope fields

| Field        | Type   | Required | Description                                                                 |
| ------------ | ------ | -------- | --------------------------------------------------------------------------- |
| `eventId`    | string | yes      | UUID v4, generated fresh per publish. **The idempotency key.** Distinct from `orderId`: it identifies *this event*, not the order it describes. |
| `eventType`  | string | yes      | Always `"order.completed"` for this event. Lets a future consumer bound to a wildcard routing key branch on type without inspecting `data`. |
| `version`    | string | yes      | Payload schema version, currently `"1.0"`. A consumer that receives an unrecognised major version must dead-letter the message rather than guess. |
| `occurredAt` | string | yes      | ISO-8601 UTC timestamp of when the order completed — the business moment, not the publish moment. |
| `data`       | object | yes      | The domain payload; fields below.                                            |

### 7.3 `data` fields

| Field           | Type            | Required | Description                                                       |
| --------------- | --------------- | -------- | ----------------------------------------------------------------- |
| `orderId`       | string (UUID v4)| yes      | The order's public identifier, as returned by `POST /orders/checkout`. Stored on the notification and used by `GET /notifications/order/:orderId`. |
| `userId`        | string          | yes      | Who placed the order. Used by `GET /notifications?userId=`.        |
| `customerEmail` | string          | yes      | Included so the consumer needs no callback to the Order Service to compose the message. |
| `items`         | array           | yes      | At least one element. Item fields below.                          |
| `totalAmount`   | number          | yes      | ≥ 0. The server-calculated order total.                            |
| `status`        | string          | yes      | Always `"CONFIRMED"`.                                              |

**`items[]` element**

| Field      | Type    | Required | Description                                    |
| ---------- | ------- | -------- | ---------------------------------------------- |
| `cakeId`   | string  | yes      | Catalog identifier of the cake                 |
| `name`     | string  | yes      | Cake name as it was at checkout time           |
| `price`    | number  | yes      | ≥ 0. Unit price paid                           |
| `quantity` | integer | yes      | ≥ 1                                            |

### 7.4 The event carries everything the consumer needs

`data` deliberately duplicates the whole order rather than sending only `orderId` and letting the
consumer fetch the rest. Sending just an identifier would force the Notification Service to call the
Order Service synchronously — reintroducing exactly the coupling the event was chosen to avoid, and
adding a second synchronous dependency the architecture does not want. It would also make the event
non-self-describing: a message sitting in the DLQ would be uninterpretable without querying a live
service.

The consumer therefore never calls any other service. It reads the message, writes a notification, and
acks.

---

## 8. Producer and consumer summary

| Role         | Service               | Trigger                                        | Effect                                                                 |
| ------------ | --------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| **Producer** | Order Service         | Successful `POST /orders/checkout`, after the order is committed | Publishes one persistent `order.completed` message to `cake-delight.events` |
| **Consumer** | Notification Service  | Message delivered on `notification.order-completed` | Inserts one `Notification` document keyed by `eventId`; acks           |

---

## 9. Configuration

Every value in this document is supplied by environment variables. No exchange, queue, routing key or
broker URL is hardcoded in any source file.

**Order Service (publisher)**

```
RABBITMQ_URL=amqp://localhost:5672
RABBITMQ_EXCHANGE=cake-delight.events
RABBITMQ_ROUTING_KEY=order.completed
```

**Notification Service (consumer)**

```
RABBITMQ_URL=amqp://localhost:5672
RABBITMQ_EXCHANGE=cake-delight.events
RABBITMQ_QUEUE=notification.order-completed
RABBITMQ_ROUTING_KEY=order.completed
RABBITMQ_DLX=cake-delight.dlx
RABBITMQ_DLQ=notification.order-completed.dlq
MAX_DELIVERY_ATTEMPTS=3
```

---

## 10. How to verify this contract (Phases 3–4)

1. Check out an order; confirm `POST /orders/checkout` returns 201.
2. Open the RabbitMQ management UI on port 15672; confirm `cake-delight.events`,
   `notification.order-completed`, `cake-delight.dlx` and `notification.order-completed.dlq` all exist
   and are durable.
3. `GET /notifications/order/:orderId` returns one notification with `deliveryStatus: "SENT"`.
4. **Idempotency:** republish the identical event (same `eventId`) from the management UI. Confirm the
   notification count for that order stays at **one**, and the consumer logs a duplicate-skipped line.
5. **Resilience:** stop the Notification Service, check out two orders, restart it. Confirm both
   notifications appear — the messages waited in the durable queue.
6. **Dead-lettering:** publish a message with a malformed body. Confirm it lands in
   `notification.order-completed.dlq` and that the main queue continues processing valid events.

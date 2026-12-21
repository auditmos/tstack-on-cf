---
paths:
  - "src/hono/**/*.ts"
---

# Hono Framework Rules

## App Setup

- Build every endpoint with `createHono(...middleware)` from `src/hono/factory.ts` — it types bindings as `Env`
- Mount endpoints on `apiHono` in `src/hono/api.ts`; `src/server.ts` calls `apiHono.fetch`
- Access env via `c.env`, not `process.env`

## Middleware

Global, in `api.ts`: `requestId()` (a caller's well-formed `X-Request-Id`, else `cf-ray`, else a UUID — echoed as `X-Request-Id`) → `catchNonError` (hands `onErrorHandler` a thrown value that is not an `Error`, which Hono's `onError` never gets; **(2026-12-17)** it goes after the middlewares that only add headers, here `requestId()` alone, and ahead of every other middleware and route, so its 500 carries their headers: add a secure-headers or CORS middleware before it, anything else after) → `apiHono.onError(onErrorHandler)` → `apiHono.notFound(...)`, which hands `onErrorHandler` a 404 `NOT_FOUND` `AppError` (see Errors). Read the id with `c.get("requestId")`; never draw another or write a request-id middleware of your own.

Middleware passed to `createHono()` runs on `*` before the endpoint's handlers. Attach an endpoint's auth there: it is only as protected as the factory call that built it. Server functions never pass through Hono, so they need their own check (`frontend/tanstack.md`). The template ships no auth — see the README's "Security posture" section before deploying.

Write your own middleware in `src/hono/middleware/`. It short-circuits by **throwing** — an `AppError`, or Hono's `HTTPException` (which Hono's own middleware, e.g. `bearerAuth`, already throws) — never by returning `c.json(...)` or any other response (`c.text`, `c.body`, `Response.json`): that skips `onErrorHandler`, so the body loses `requestId`. The `no-middleware-json-response` Biome plugin fails lint there, except in `error-handler.ts`, on any response a middleware writes through its context, whatever the context is named (`c`, `ctx`, `context: Context`), with `json`, `text`, `body`, `html` or `newResponse`, and **(2026-12-17)** on a middleware that returns `new Response(…)` or `Response.json(…)` itself; a `Response` built as an `HTTPException`'s `res` stays allowed. A middleware is a function of two parameters, the context first; a context named `c` is reported in any function, one parameter or two (`async (c) => c.json(…)`). It does not see a one-parameter function whose context has another name, a destructured context or `c.res =`: review owns those.

## Handlers and Services

- Handlers are thin: validate, call one service, `unwrap` its `Result<T>`, shape the success response
- Services in `src/hono/services/{name}-service.ts` hold the business rules and the `@/db/{domain}` calls, and return `Result<T>` — a failure the caller should expect (not found, conflict) is `{ ok: false, error: AppError }`, never a thrown `AppError`; anything unexpected still throws, as it came
- `unwrap` from `@/core/errors` returns the data or throws the `AppError`, so `onErrorHandler` stays the one error renderer

```ts
clientsEndpoint.get('/:id', async (c) => {
  const { id } = parseRequest(IdParamSchema, { id: c.req.param('id') })
  return c.json({ data: unwrap(await clientService.getClientById(id)) })
})
```

## Request Validation

Validate with `parseRequest` and `parseJsonBody` from `src/hono/validation.ts`, against named schemas from `@/db/{domain}` — never inline `z.object()`. Both throw a `VALIDATION` `AppError` carrying the first failing issue's message and its field (the path joined by `.`; none for an empty path), so the client can show it under that field. Never Zod's `error.message` or `z.prettifyError()`.

```ts
import { ClientCreateRequestSchema, IdParamSchema } from '@/db/client'
import { parseJsonBody, parseRequest } from '@/hono/validation'

const { id } = parseRequest(IdParamSchema, { id: c.req.param('id') })
const data = await parseJsonBody(ClientCreateRequestSchema, c.req)
```

Read a JSON body only through `parseJsonBody`: `c.req.json()` throws a bare `SyntaxError` on malformed input, which the global handler turns into a 500. `src/hono/request-bodies.test.ts` enforces this. Not `zValidator`: its default hook answers with its own error shape, not `{ error, code, field?, requestId }`.

## Errors

`onErrorHandler` in `src/hono/middleware/error-handler.ts` renders every error body; each carries a `code` clients branch on, and the `requestId` that the response's `X-Request-Id` header and the log line also carry.

| Source | How | Body |
|---|---|---|
| Service | return `{ ok: false, error: AppError }`; the handler's `unwrap` throws it | `{ error, code, field?, requestId }` with the `AppError` status; `field` whenever it is a string, `""` included; never logged when its status is an integer from 400 to 599, a 5xx included. Any other status (600, 200, 302) is a wiring mistake: logged and answered like the last row |
| Validation | `parseRequest` / `parseJsonBody` throw a `VALIDATION` `AppError` | same, 400 |
| Middleware short-circuit (auth, rate limit) | throw `AppError`, or `HTTPException` from `hono/http-exception` | `HTTPException` → `{ error, code, field?, requestId }` plus a prepared JSON body's other fields (e.g. `retryAfter`), with its status and its prepared response's headers (e.g. `WWW-Authenticate`), cookies and `Vary` merged, `X-Request-Id` and the old body's headers ignored (`error-handling.md`); logged like the row below when its status is ≥ 500 |
| No route matches: an unknown path, the bare `/api`, too many segments, a wrong method on a known path, a trailing slash, a preflight; or a handler returns `c.notFound()` | `apiHono.notFound` hands `onErrorHandler` an `AppError("Not Found", "NOT_FOUND", 404)` | `{ error: "Not Found", code: "NOT_FOUND", requestId }`, 404, never the URL, not logged; a `HEAD` gets the same status and headers with no body. A wrong method is a 404, not a 405 (the contract has no code for it), and a trailing slash is not matched to its route |
| Anything unexpected, a thrown value that is not an `Error` included (`catchNonError` hands it on; its record's `error` is `{ name: "NonError", message }`) | let it propagate | logged as one redacted `unhandled_error` record (`{ message, requestId, method, route, error: { name, message, stack, cause } }`, `cause` the database's reason and SQLSTATE behind a failed query, written by `logUnhandledError` in `src/core/unhandled-error.ts`), then `{ error: "Internal server error", code: "INTERNAL", requestId }` with 500 — the message never leaves the Worker |

An `HTTPException`'s `error` is its prepared JSON body's `error`, else its message, else a non-JSON prepared body's text (`bearerAuth`'s `Unauthorized`), else the status text. Its `code` is the prepared JSON body's `code`, else by status. The table below is the same in all three Hono templates:

| Status | 400 | 401 | 403 | 404 | 409 | 429 | other 4xx | 5xx |
|---|---|---|---|---|---|---|---|---|
| `code` | `VALIDATION` | `UNAUTHORIZED` | `FORBIDDEN` | `NOT_FOUND` | `CONFLICT` | `RATE_LIMITED` | `BAD_REQUEST` | `INTERNAL` |
| `error` | `Bad Request` | `Unauthorized` | `Forbidden` | `Not Found` | `Conflict` | `Too Many Requests` | `Request failed` | `Internal server error` |

A `requestId` in the prepared body is replaced by the request's. Its `field` is kept only when it is a string.

Which error class when, and Postgres error mapping, are in `error-handling.md`.

## Response Patterns

```ts
return c.json({ data: client })              // one entity; add 201 on create
return c.json({ data: rows, pagination })    // a list — pagination is { total, limit, offset, hasMore }
return c.body(null, 204)                     // a delete
```

The health endpoints are exempt: their bodies are shaped for probes.

# Error Handling

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | `src/db/` |
| Service | Return `Result<T>`; map expected failures (not found, conflict) to an `AppError` | `src/hono/services/` |
| Handler | `unwrap` the service's `Result`; validation throws a `VALIDATION` `AppError` | `src/hono/api/` |
| Middleware | Throw `AppError` or `HTTPException` — never return error JSON | `src/hono/middleware/` |
| Renderer | `onErrorHandler` writes every error body, with `requestId` | `src/hono/middleware/error-handler.ts` |
| Server function | Throw `AppError` for expected failures, validate with `parseRequest`, no `try`/`catch`; `serverFnErrors` (registered in `src/start.tsx`) logs and replaces anything else with a 500 `INTERNAL` `AppError` | `src/core/functions/`, `src/core/middleware/server-fn-errors.ts` |
| Frontend | Fetch helpers throw `ApiError` via `toApiError`; branch on its `status`, `code`, `field` | `src/routes/`, `src/components/` |

## Error Classes

Every error class lives in `src/core/errors.ts`. A bare `Error` gives callers, tests and logs no type to branch on, so the `no-raw-throw` Biome plugin fails lint on `throw new Error(…)` and `throw Error(…)` with any arguments, and the same for the built-in subclasses (`TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`, `AggregateError`), anywhere in `src/` outside tests and test helpers (`*.fixture.ts`).

| Class | Throw it for | What happens |
|-------|--------------|--------------|
| `AppError` | A known failure the API maps to a response, or a server function's expected failure | `onErrorHandler` sends `{ error, code, field?, requestId }` with its status — the message reaches the client. Its status is an integer from 400 to 599: any other (600, 200, 302) is a wiring mistake, like an `InvariantError`, logged and answered as the generic 500 `INTERNAL` by `onErrorHandler` and `serverFnErrors` alike (`isAnswerableAppError`, the owner's decision of 2026-12-17). `field` is there whenever it is a string, `""` included, as for an `HTTPException` (the owner's decision of 2026-12-17 for all four templates). `code` is an `ErrorCode`, one of the contract's eight: `VALIDATION`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`. Add a domain code to `ERROR_CODES` only when a client must branch on it, and widen the type test in `src/core/errors.test.ts` that pins the eight; never rename a core one. Its optional `requestId` property (not a constructor argument) is set by `serverFnErrors` on every `AppError` leaving a server function, and `appErrorAdapter` brings `message`, `code`, `status`, `field` and `requestId` to the browser as an `AppError` |
| `HTTPException` (Hono's) | A middleware short-circuit; Hono's own middleware (`bearerAuth`, …) throws it | `{ error, code, field?, requestId }` with its status, plus a prepared JSON body's other fields (e.g. `retryAfter`); `field` only when the prepared JSON's is a string. Its response's headers are added to those already set: every `Set-Cookie` beside the context's, `Vary` values merged, `X-Request-Id` and the old body's headers (`Content-Type`, `Content-Length`, `Content-Encoding`, `Content-Language`, `Content-Location`, `Content-Disposition`, `Content-Range`, `Transfer-Encoding`, `ETag`, `Last-Modified`) ignored, any other (e.g. `WWW-Authenticate`, `Retry-After`) replacing one of the same name; names match whatever their case. `error`: the prepared JSON `error`, else its message, else a non-JSON prepared body's text, else the status text — 400 `Bad Request`, 401 `Unauthorized`, 403 `Forbidden`, 404 `Not Found`, 409 `Conflict`, 429 `Too Many Requests`, other 4xx `Request failed`, 5xx `Internal server error` (the same in all three Hono templates). `code`: the prepared JSON `code`, else by status — 400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 429 `RATE_LIMITED`, other 4xx `BAD_REQUEST`, 5xx `INTERNAL`. Logged when its status is ≥ 500 |
| `ApiError` | A failed fetch on the client, built with `toApiError(res, fallback)` | Keeps the API's status, code, field and `requestId` (body, else `X-Request-Id` header); falls back to `fallback` when the body is not JSON |
| `InvariantError` | A state that means the code is wrong (wiring mistake, broken contract) | Not an `AppError`, so it becomes a logged generic 500 and its message never reaches the client |

Never add another class extending `Error`: app source has only the three in `src/core/errors.ts`. The `no-error-subclass` Biome plugin fails lint on a class extending `Error`, a built-in subclass, `AppError`, `InvariantError`, `ApiError` or `HTTPException` anywhere else in `src/` outside tests and test helpers. A new expected failure is an `AppError` with a fitting code, a wiring mistake an `InvariantError`. Let unexpected errors propagate to their boundary (`onErrorHandler`, `serverFnErrors`): it logs them and answers a generic 500.

## Logging Unexpected Errors

`logUnhandledError(error, { requestId, method, route }, env)` in `src/core/unhandled-error.ts` writes the one record of an unexpected error, once, as `console.error(JSON.stringify(record))`. Never log an unexpected error any other way: Biome's `noConsole` is an error in app source, and no component logs an error (`DefaultCatchBoundary`, the root `errorComponent`, also renders on the server, where `console.error(error)` would be a line neither JSON nor redacted). A deliberate log line elsewhere (the readiness check, the demo server function) is `console.*(JSON.stringify(…))` with a `biome-ignore lint/suspicious/noConsole: <reason>`; `src/core/structured-logging.test.ts` checks the `JSON.stringify` in `core/`, `hono/`, `db/`, `server.ts`, `components/` and `routes/`.

```json
{ "message": "unhandled_error", "requestId": "…", "method": "GET", "route": "/api/clients/:id",
  "error": { "name": "DrizzleQueryError", "message": "…", "stack": "…" } }
```

- **What is logged:** anything that is neither an `AppError` nor an `HTTPException`, an `AppError` whose status is not an integer from 400 to 599 (a wiring mistake), and an `HTTPException` with status ≥ 500. An `AppError` whose status is an integer from 400 to 599 is never logged, a 5xx included (the owner's decision of 2026-12-17 for all four templates), and an `HTTPException` below 500 is a deliberate answer, not logged.
- **A thrown value that is not an `Error`** is logged with `error: { name: "NonError", message }` (its text, redacted) and answered as the generic 500. Hono passes only an `Error` to `onError`, so `catchNonError` in `src/hono/middleware/error-handler.ts`, registered right after `requestId()` in `src/hono/api.ts`, hands such a value to `onErrorHandler`; keep it there. `serverFnErrors` handles any thrown value itself. In a server function, `redirect()`, `notFound()` and a `Response` are not logged either. So never catch an unexpected error to rethrow it as an `AppError` (`"INTERNAL"`, 500): that answer leaves no record. Let it propagate.
- **`route`** is the route pattern, never the URL: `routePath(c, -1)` from `hono/route` in the API (not the deprecated `c.req.routePath`); `serverFn:<name>` in a server function (`serverFn:unknown` without a name).
- **`requestId`** in a server function is the request's `cf-ray`, else a UUID drawn once per request, so a server function calling another logs and returns one id; the error the client gets carries the same one. Code that needs a request's id reads it and never draws its own: `c.get("requestId")` in the API, `currentRequestId()` in `src/core/middleware/server-fn-errors.ts` (export it) for a new boundary on the Start side.
- **A thrown falsy value** (`null`, `""`, `0`, `false`, `NaN`) is logged and replaced like any other; Start hands it to the boundary as the chain result's `error`, not as a rejection.
- **`error`** is `{ name, message, stack }`, always strings, whatever the thrown value's fields hold, and the function never throws. `name` is the class's name when `name` is not a non-empty string or is the inherited `"Error"` (`HTTPException`); `message` is `String(message)`, else the value's tag, else `[unprintable]`; `stack` is kept only when it is a non-empty string; a non-`Error` value is `{ name: "NonError", message }`.
- **Redaction:** the values of the env's `SECRET_NAMES` that are 8+ characters long become `[redacted]` in `error.name`, `error.message` and `error.stack`, both as stored and in their `encodeURIComponent` form (the bound is on the stored value). Every occurrence of every form is found on the original text, overlapping ones included; spans sharing a character become one `[redacted]`, touching ones stay separate, so no secret's tail survives another's. A failed Drizzle query's parameters go too: everything after the first `\nparams: ` following a `Failed query: ` (the SQL stays); in `stack`, each verbatim copy of the message loses only its parameters and the frames stay, and without the message verbatim everything after `params: ` goes. `redactedErrorMessage(error, env)` gives the record's `error.message` for another log line that may carry a driver's message (the readiness check); like the record, it never throws, whatever the error holds. Invalid database settings throw a fixed `InvariantError` at the first `getDb()`, never the driver's message (`db/neon.md`). `SECRET_NAMES` must equal `secrets.required` in `wrangler.jsonc`; `src/secrets-contract.test.ts` fails when they differ, so add a new secret to both.

## Result Pattern

A service returns `Result<T>` (`{ ok: true, data } | { ok: false, error: AppError }`) for every failure its caller should expect, so the failure is visible in its signature; it never throws one. The handler calls `unwrap(result)`, which returns the data or throws the `AppError` for `onErrorHandler` to render — no handler writes error JSON.

```ts
// service
const client = await clientQueries.getClient(id)
return client ? { ok: true, data: client } : { ok: false, error: new AppError('Client not found', 'NOT_FOUND', 404) }

// handler
return c.json({ data: unwrap(await clientService.getClientById(id)) })
```

## Drizzle Error Unwrapping

`error.cause` holds original Postgres error, NOT `error.message`.
`error.message` = `"Failed query: <SQL>\nparams: <values>"` — never contains constraint info.
Check `error.cause.code` for pg codes (e.g. `23505` = unique violation). Map it in the service:

```ts
try {
  return { ok: true, data: await clientQueries.createClient(data) }
} catch (error) {
  if (isUniqueViolation(error)) {
    return { ok: false, error: new AppError('Email already exists', 'CONFLICT', 409, 'email') }
  }
  throw error
}
```

## Error Responses

Never put Zod's `error.message` or `z.prettifyError()` in a response — they hold every issue. `parseRequest` and `parseJsonBody` (`src/hono/validation.ts`) throw a `VALIDATION` error with the first issue's message and `field`, its path joined by `.`, instead. With an empty path `field` stays `undefined`, never `""`: an `AppError`'s `""` reaches the body. The body shape per source is in `api/hono.md`'s Errors table.

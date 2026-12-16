# Error Handling

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | `src/db/` |
| Service | Return `Result<T>`; map expected failures (not found, conflict) to an `AppError` | `src/hono/services/` |
| Handler | `unwrap` the service's `Result`; validation throws a `VALIDATION` `AppError` | `src/hono/api/` |
| Middleware | Throw `AppError` or `HTTPException` — never return error JSON | `src/hono/middleware/` |
| Renderer | `onErrorHandler` writes every error body, with `requestId` | `src/hono/middleware/error-handler.ts` |
| Frontend | Fetch helpers throw `ApiError` via `toApiError`; branch on its `status`, `code`, `field` | `src/routes/`, `src/components/` |

## Error Classes

Every error class lives in `src/core/errors.ts`. A bare `Error` gives callers, tests and logs no type to branch on, so the `no-raw-throw` Biome plugin fails lint on `throw new Error(` anywhere in `src/` outside tests.

| Class | Throw it for | What happens |
|-------|--------------|--------------|
| `AppError` | A known failure the API maps to a response | `onErrorHandler` sends `{ error, code, field?, requestId }` with its status — the message reaches the client. `code` is an `ErrorCode`, one of the contract's eight: `VALIDATION`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL` |
| `HTTPException` (Hono's) | A middleware short-circuit; Hono's own middleware (`bearerAuth`, …) throws it | `{ error, code, requestId }` with its status, plus a prepared JSON body's other fields (e.g. `retryAfter`); its response's headers (e.g. `WWW-Authenticate`) are kept. `error`: the prepared JSON `error`, else its message, else a non-JSON prepared body's text, else `"Request failed"`. `code`: the prepared JSON `code`, else by status — 400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 429 `RATE_LIMITED`, other 4xx `BAD_REQUEST`, 5xx `INTERNAL` |
| `ApiError` | A failed fetch on the client, built with `toApiError(res, fallback)` | Keeps the API's status, code, field and `requestId` (body, else `X-Request-Id` header); falls back to `fallback` when the body is not JSON |
| `InvariantError` | A state that means the code is wrong (wiring mistake, broken contract) | Not an `AppError`, so it becomes a logged generic 500 and its message never reaches the client |

Add a new class only when none of these fits. Let unexpected errors propagate to `onErrorHandler`: it logs them with `requestId` and answers a generic 500.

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

Never put Zod's `error.message` in a response — it is a JSON dump of every issue. `parseRequest` and `parseJsonBody` (`src/hono/validation.ts`) throw a `VALIDATION` error with the first issue's message and field instead. The body shape per source is in `api/hono.md`'s Errors table.

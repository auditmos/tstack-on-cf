# Decision: one error renderer, services return `Result<T>`, every error body carries `requestId`

**Status:** accepted · **Applies to:** `src/hono/`, `src/core/errors.ts`, `src/core/unhandled-error.ts`, `src/core/middleware/server-fn-errors.ts`, `src/start.tsx`, `src/db/setup.ts`, `src/db/connection-string.ts`, `src/db/health/queries.ts`, `scripts/seed.ts`, `src/components/default-catch-boundary.tsx`, `biome.json`, `.biome-plugins/`

## Decision

The API follows the error model of the sibling template hono-on-cf, adapted to
this repository:

- `requestId()` from `hono/request-id` runs first on every `/api/*` request. It
  keeps a caller's well-formed `X-Request-Id`, else uses Cloudflare's `cf-ray`,
  else a UUID, and echoes it as `X-Request-Id`. `catchNonError` runs after
  the middlewares that only add headers, which here is `requestId()` alone,
  and ahead of everything else (below).
- `onErrorHandler` (`src/hono/middleware/error-handler.ts`) is the only code
  that writes an error body, and every body carries `code` and `requestId`.
  The body follows the error contract shared by the four Cloudflare templates,
  [#44](https://github.com/auditmos/tstack-on-cf/issues/44) (points 1 and 2):
  - an `AppError` becomes `{ error, code, field?, requestId }` with its status.
    `field` is there whenever the `AppError`'s is a string, the empty string
    included, and absent only when it has none. The owner decided on
    2026-12-17 that this one rule decides `field` in all four templates, for
    an `AppError` as for an `HTTPException`'s prepared `field` below;
  - Hono's `HTTPException` becomes `{ error, code, field?, requestId }` with its status
    and its prepared response's headers, added to those already set (#54):
    every `Set-Cookie` is kept beside the cookies set on the context; `Vary`
    values are merged into the `Vary` already set, each once whatever its case;
    `X-Request-Id` is ignored, so this request's id stays; the headers of the
    old body (`Content-Type`, `Content-Length`, `Content-Encoding`,
    `Content-Language`, `Content-Location`, `Content-Disposition`,
    `Content-Range`, `Transfer-Encoding`, `ETag`, `Last-Modified`) are ignored,
    since the answer is a new JSON body; any other header (`WWW-Authenticate`,
    `Retry-After`) replaces one of the same name. The ignored list is closed.
    Header names match whatever their case. A prepared JSON object body's
    other fields are kept as sent (e.g. `retryAfter`), except `field`, kept
    only when it is a string. `error` is the prepared JSON body's `error` if it
    is a non-empty string, else the exception's non-empty message, else the
    prepared body's text when it is not JSON and not empty (`bearerAuth`'s
    `Unauthorized`), else the status text: 400 `Bad Request`, 401
    `Unauthorized`, 403 `Forbidden`, 404 `Not Found`, 409 `Conflict`, 429
    `Too Many Requests`, any other 4xx `Request failed`, any 5xx
    `Internal server error`. `code` is the prepared JSON body's `code` if it is a
    non-empty string (even one outside `ErrorCode`), else the status's: 400
    `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409
    `CONFLICT`, 429 `RATE_LIMITED`, any other 4xx `BAD_REQUEST`, any 5xx
    `INTERNAL`. A `requestId` in the prepared body is replaced. One of status
    500 or more is also logged. The three Hono templates (tstack-on-cf,
    saas-on-cf, hono-on-cf) build this body the same way;
  - anything else is logged and becomes a generic 500,
    `{ error: "Internal server error", code: "INTERNAL", requestId }`.

  An `AppError` whose status is an integer from 400 to 599 is never logged, a
  5xx included: it is a deliberate answer. The owner confirmed this for all
  four templates on 2026-12-17.
- **(2026-12-17)** An `AppError` whose status is not an integer from 400 to
  599 (e.g. 600, 200, 302) is a wiring mistake, like an `InvariantError`: the
  renderer logs the record and answers the generic 500 `INTERNAL`. In
  TanStack Start, the server-function middleware does the same (it lets
  through only an `AppError` with a 400–599 status). Both read the rule from
  `isAnswerableAppError` in `src/core/errors.ts`. Until then the renderer
  handed `c.json` any status: a 200 or a 302 carried the error body under a
  success or redirect status, and a 600 made the `Response` constructor
  throw, so the record named a `RangeError`, not the `AppError`.
- **(2026-12-17)** A thrown value that is not an `Error` is logged with
  `error: { name: "NonError", message }` (its text, redacted) and answered as
  the generic 500. Hono passes only an `Error` to `onError`, so in the Hono
  templates a middleware in `error-handler.ts` hands such a value to the
  renderer. **(2026-12-17)** It is registered after the middlewares that
  only add headers (`requestId()`, secure headers, CORS) and ahead of every
  other middleware and route, so its 500 carries the headers any other error
  response carries. Here it is `catchNonError`, registered in
  `src/hono/api.ts`, where `requestId()` is the only header middleware, so
  it comes right after it; a header middleware added later goes between the
  two, anything else after. A non-`Error` unwinds through every middleware
  outside it without running their code after `next()`, while an `Error`
  reaches `onError` at the innermost layer and lets them finish: in
  saas-on-cf, registered outside secure headers and CORS, its 500 lacked
  their headers. A value thrown by a header middleware itself would escape
  it; `requestId()` throws none. It sets `c.res` rather
  than returning the answer, because Hono drops a returned response once one
  is set, so a value thrown after `next()` is answered too. Until then such a
  value escaped `apiHono.fetch`: Cloudflare answered its own 500, without
  `requestId`, and nothing was logged. `serverFnErrors` already handled any
  thrown value.
- Every 404 that Hono answers itself (#53) is the contract's body: no route
  matches (an unknown path, the bare `/api`, a wrong method, a trailing
  slash), or a handler calls `c.notFound()`. `apiHono.notFound` hands
  `onErrorHandler` `new AppError("Not Found", "NOT_FOUND", 404)`, so the answer
  is `{ error: "Not Found", code: "NOT_FOUND", requestId }`, never the URL,
  and it is not logged. The owner decided on 2026-12-17 that all three Hono
  templates answer an unknown route this way; hono-on-cf adopts it then. The
  text is `Not Found`, the status text an `HTTPException(404)` answers with.
- An unexpected error is logged as one record (#44, point 6), written by
  `logUnhandledError` in `src/core/unhandled-error.ts`, once, as
  `console.error(JSON.stringify(record))`. The API calls it from
  `onErrorHandler`; server functions call it from their boundary,
  `serverFnErrors` (below).

  ```json
  { "message": "unhandled_error", "requestId": "…", "method": "GET", "route": "/api/clients/:id",
    "error": { "name": "DrizzleQueryError", "message": "…", "stack": "…",
               "cause": { "name": "NeonDbError", "message": "…", "code": "28P01" } } }
  ```

  - `route` is the route pattern, never the URL, which carries ids and the
    query. In the API it is `routePath(c, -1)` from `hono/route`: the
    endpoint's pattern, even when a `createHono` middleware threw.
  - `name`, `message` and `stack` are always strings, and the function never
    throws, whatever the thrown value or its fields hold: JavaScript does not
    enforce an `Error`'s field types (`Object.assign(new Error(t), json)` can
    make `message` an array). A field whose read throws counts as `undefined`.
  - `error.name` is the error's `name`, or its class's name when `name` says
    nothing: not a non-empty string, or the inherited `"Error"` that a subclass
    such as Hono's `HTTPException` leaves. `"Error"` when the class has no
    usable name either.
  - `error.message` is `String(message)`; when that throws, the value's tag
    (`[object Object]`), else `[unprintable]`. `stack` is kept only when it
    is a non-empty string, and left out otherwise. A thrown value that is not an
    `Error` is `{ name: "NonError", message }`, its text found the same way.
  - **(2026-12-17)** `error.cause` is `{ name, message, code? }` when the
    error has a `cause`: `name` and `message` described and redacted as the
    error's own, `code` the cause's `code` when it is a string (a Postgres
    SQLSTATE such as `23505` or `28P01`). One level deep, no `stack`. A
    cause that is not an `Error` logs `{ name: "NonError", message }`; a
    cause that cannot be read is left out. A Drizzle query error keeps the
    database's reason there: its own message holds only the SQL. Here a
    `cause` of `undefined` counts as none (Drizzle sets one on every query
    error), a thrown value that is not an `Error` never has one, and `code`
    goes through the same redaction as `message`, which leaves a SQLSTATE as
    it is. Until then the record held only `Failed query: … params:
    [redacted]`, and a wrong password or a missing relation read the same.
  - **(2026-12-17)** A health check that catches a failure, rather than
    letting it propagate, logs it as one line,
    `console.error(JSON.stringify({ message: "health_check_failed", check, error }))`,
    written by `logHealthCheckFailure({ check, error, env })` in the errors
    module: `check` names what failed (`database`, `dataServiceBinding`),
    `error` is described and redacted as the record's `error`. It never
    throws, and a health check logs no other way. The health response itself
    stays outside the contract. Here the errors module for logging is
    `src/core/unhandled-error.ts`, and the one such check is
    `checkDatabase(env)` (`src/db/health/queries.ts`), `check: "database"`.
    It replaces the readiness check's own line,
    `{ message: "db health check failed", error: <string> }`, which kept
    only the message.
  - **(2026-12-17)** A seed script that fails writes one line to stderr,
    `{ message: "seed_failed", error }`, `error` described and redacted as
    the record's `error` (with the process's env), and exits 1. Never the raw
    error, and never nothing. Here `scripts/seed.ts` writes it with
    `describeLoggedError(error, process.env)` from
    `src/core/unhandled-error.ts`, a module that imports nothing, so the
    script still runs under tsx in Node; missing `DATABASE_*` settings fail
    through the same line, as an `InvariantError`. Until then it printed
    `console.error("Seed failed:", err)`.
  - The values of the Worker's secrets that are 8 or more characters long
    become `[redacted]` in `error.name`, `error.message` and `error.stack`,
    before `JSON.stringify`, each as stored and in its
    `encodeURIComponent` form, the form a connection string carries it in
    (#51). The bound is on the stored value: a shorter secret is redacted in
    neither form, though its encoded form may be longer. The names are
    `SECRET_NAMES`, which `src/secrets-contract.test.ts` keeps equal to
    the `bindings.secret()` names of every mode in `cloudflare.config.ts`.
  - Redaction is overlap-safe: every occurrence of every form of every secret
    is found on the original text, overlapping occurrences of one value
    included, and every character inside one is redacted. Spans that share a
    character become one `[redacted]`; spans that only touch stay two. So a
    username `abcdefgh12345678` and a password `12345678ijklmnop` in
    `abcdefgh12345678ijklmnop` leave `[redacted]`, not `[redacted]ijklmnop`,
    whatever order the secrets are in.
  - A failed Drizzle query's parameters are redacted too: its message is
    `Failed query: <SQL>\nparams: <values>`, and the values are what the
    caller sent (emails, tokens). In each text, everything after the first
    `\nparams: ` that follows a `Failed query: ` becomes `[redacted]`; the SQL
    stays. The stack keeps its frames: each verbatim occurrence of the message
    in it loses only its own parameters, and a `\nparams: ` elsewhere after a
    failed query loses everything after it. When the stack does not hold the
    message verbatim, everything after its `params: ` goes, frames included,
    since the parameters' end is unknown. Parameter spans merge with secret
    spans in the same pass.
  - Nothing else is redacted: the URL, headers and body are never in the
    record. The `health_check_failed` and `seed_failed` lines carry the
    record's `error`, found and redacted the same way, parameters and cause
    included, so neither throws on an error whose `message` is not a string.
  - No component logs (2026-12-17). `DefaultCatchBoundary`, the root
    `errorComponent`, also renders on the server for a loader that fails
    during SSR, and its `console.error(error)` wrote a line there that was
    neither JSON nor redacted; it now logs nothing, as saas-on-cf's does.
    `src/core/structured-logging.test.ts` requires `JSON.stringify` in every
    console call in `core/`, `hono/`, `db/`, `server.ts`, `components/` and
    `routes/`.
- Invalid database settings fail at the first database use, not before (#51).
  `initDatabase` only records the settings, so `src/server.ts` has no error
  handling of its own; `getDb` opens the connection with `connectDatabase`
  (`src/db/connection-string.ts`), which builds the string with
  `connectionString`, and so does `scripts/seed.ts`. When a setting has no value (empty, or a
  secret never set, which is `undefined` whatever `Env` says), a credential
  cannot be encoded (a lone surrogate), the string is not a valid URL, its host
  is not one a web URL may have or `neon()` rejects it, `connectDatabase` throws an `InvariantError` with one fixed
  message that names `DATABASE_HOST`, `DATABASE_USERNAME` and
  `DATABASE_PASSWORD` and holds no value. The library's error is dropped, not
  kept as `cause`: `neon()`'s message holds the whole connection string. Since
  1.2 the driver checks the string only at the first query, so
  `connectionString` checks the host itself (2026-12-21). A request
  that needs no database (`/api/health/live`) is unaffected; one that does
  fails through the existing boundaries: `onErrorHandler` and `serverFnErrors`
  log one `unhandled_error` and answer the generic 500, and `checkDatabase`
  answers `disconnected`.
- Server functions have one error boundary of their own (#44, point 8; #47):
  `serverFnErrors` in `src/core/middleware/server-fn-errors.ts`, registered in
  `src/start.tsx` as `functionMiddleware`, so it runs first and wraps every
  server function's handler, validators and later middleware.
  - An `AppError` whose status is an integer from 400 to 599 passes, with
    `requestId` set. It is not logged. One with any other status is a wiring
    mistake, handled as anything else below (2026-12-17).
  - A `redirect()`, a `notFound()` or a `Response` passes unchanged: Start
    throws these on purpose, for navigation.
  - Anything else, an `Error` or a value that is not one, is logged once with
    `logUnhandledError` and replaced by
    `new AppError("Internal server error", "INTERNAL", 500)`, so a database
    message never reaches the browser. The record's `method` is the server
    function's HTTP method and its `route` is `serverFn:<name>`, the name Start's
    compiler gives the function (`serverFn:listClients`), or `serverFn:unknown`.
    The secrets to redact come from `env` of `cloudflare:workers`.
  - A thrown `null`, `""`, `0`, `false` or `NaN` counts as thrown too, and since
    Start 1.169 a thrown `undefined`: `next()` rejects with any of them. The
    release candidates resolved with a falsy one as the result's `error`, where
    the boundary still looks, and took a thrown `undefined` for a success.
  - A failure the result delivers after the handler returned is handled like
    a throw (#52). The boundary walks the handler's value (arrays, plain
    objects, prototype `Object.prototype` or `null`, `Map` values and `Set`
    members, to any depth and through cycles, and what a wrapped value
    resolves or yields) and wraps each thenable, async iterable, sync
    iterable and `ReadableStream`. A rejection (`undefined` included), an
    iterator's throw or a stream's error then goes through the handling
    above, under the `requestId`, `method` and `route` read while the
    boundary ran: the request may be over by the time the source fails. A
    delivered value whose walk throws (a getter) is a failure too. A source
    reached twice gets one wrapper and logs once; a rejected promise nothing
    awaits still logs. An iterable's own properties, async or sync, are
    walked too. When that walk throws, the wrapper is not built, and each
    place that reaches the iterable reads it again and fails, one record
    each, as a plain object whose walk throws does (#56).
  - A sync iterable is guarded like an async one (#56): seroval reads it to
    its end while it sends the result, after the boundary returned, so a
    throw there, a rejecting item or an item whose walk throws becomes the
    handling above; a throw from `[Symbol.iterator]()` itself fails sending
    the result with its answer. A sync iterable is any object seroval reads
    through `Symbol.iterator`: a plain object, a class instance or a
    generator with the method, a `Map` or `Set` subclass, an iterator,
    `Headers`. What seroval sends by its class is left alone, as its code
    (`parseObject`, `getObjectKind`) says: an array, a `Map`, a `Set`, a
    typed array or `DataView` and a subclass of one, a boxed string, a
    `Date`, a promise, an error. `sentByClass` in `seroval-sends.ts`
    follows that code, and a table test checks each row against the
    installed seroval. A result may hold several iterables: with seroval
    1.9 the client reads each, which it could not under 1.6 (#64).
  - The wrapper of an async iterable gives what its source gives without
    the boundary, failures replaced (#57). It keeps the source's own
    properties, walked, and the well-known symbols seroval sends; a
    `Symbol.iterator` beside `Symbol.asyncIterator` is guarded sync, each
    iterator made by the source itself, as seroval calls it on the source
    (a class reading a private field works). It has the source's
    `Symbol.asyncDispose` when the source has one: it calls the source's,
    on the source, a failure the handling above, so another server function
    can take the wrapper with `await using`. An array with
    `Symbol.asyncIterator` is no source: seroval sends it as an array, so
    the walk follows it as one. A failure while an async iterable makes its
    iterator (`[Symbol.asyncIterator]()` throws or returns no iterator) in
    a value sent after the first record (a promise's value, a stream's
    chunk, an async iterable's item, and what those hold) belongs to the
    iteration only: it is logged once and rejects the first step, and the
    rest of the result still arrives. There a throw would break the whole
    response, as the call is answered already; in the first record it
    still fails the call with the answer, as #56 has it.
  - A getter the walk reads while the boundary runs and that throws is
    handled like a throw (#56): the call rejects with the handling's answer
    under the request's id, logged once, an `AppError` whole. A source the
    walk wrapped before it reports a later failure under the same id.
  - Containers on the way are copied, never changed, with the well-known
    symbols seroval sends (`Symbol.iterator`, `Symbol.asyncIterator`,
    `Symbol.toStringTag`, `Symbol.isConcatSpreadable`); a result with
    nothing to wrap is returned as the same object. Values, items and chunks
    arrive as before, in order: an item that is a promise stays a promise,
    and items after it still come. Cancelling a wrapped stream cancels its
    source. A wrapped iterator passes `next`, `return` and `throw` to its
    source at once, in any state, so ending it early, also by seroval's
    dispose when Start cancels the response, reaches the source's `return`.
    One exception: a sync one's first failure is its last step, as a
    generator's is, and as seroval reads one: it stops at the first throw
    (1.6 read on to `done` and kept only the last). After it, `next` and
    `return` answer done, `throw` throws, and the source is not called
    again. A step is done when its `done` is truthy, as seroval reads it.
    The wrapper of a generator, async or sync, is one too, so a server
    function or loader on the server can still step it. The walk is
    `guardDeferred` in `src/core/middleware/guard-deferred.ts`.
  - The walk leaves alone a value inside anything else: a class instance
    that is no iterable seroval reads, a `Map` key, a `RawStream`, the body
    of a returned `Response`. Out of its
    reach too: an `Error` returned as a value (the handler chose to return
    it), a promise a route loader makes itself, outside a server function,
    and the arguments a client sends.
  - `requestId` is the request's `cf-ray`, else a UUID, like the API's
    generator; a browser calling a server function sends no `X-Request-Id`, so
    none is read. It is drawn once per request, in a `WeakMap` keyed by Start's
    current `Request`, so a server function calling another gets the same id
    from every boundary it passes, and the client's error carries the id of the
    one record. An `AppError` instance thrown in several requests (a module
    constant) gets each request's own id.
- `appErrorAdapter`, registered in `src/start.tsx` as a serialization adapter,
  sends an `AppError`'s `message`, `code`, `status`, `field` and `requestId` to
  the browser, which gets an `AppError` back. Without it, Start's
  `ShallowErrorPlugin` sends the message only, as a plain `Error`. Start puts
  the app's adapters ahead of the router's plugins, so this one matches first.
  `src/core/middleware/server-fn-errors.test.ts` proves it with seroval, the
  way Start serializes an error and its client reads it back, with and without
  the adapter. The stack stays on the server.
- Server functions throw `AppError` for an expected failure and need no
  `try`/`catch` of their own. They validate input with `parseRequest`, typing
  the parameter as the schema's input so a caller's `data` stays checked:
  `.validator((input: z.input<typeof Schema>) => parseRequest(Schema, input))`.
  Bad input is then a 400 `VALIDATION` `AppError` with its `field`. A validator
  that is named, to be tested, lives in a module of its own, never exported from
  the server-function file: Start's compiler drops what `.validator()` is given
  from the client bundle, but an export of that file stays and ships Zod to the
  browser, which put `/` over `pnpm budget`. The model is `validateExampleInput`
  in `src/core/functions/example-input.ts`, used by `example-functions.ts`.
- `ErrorCode` (`src/core/errors.ts`) holds the contract's eight core codes:
  `VALIDATION`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`,
  `CONFLICT`, `RATE_LIMITED`, `INTERNAL`. `toApiError` keeps those and drops
  any other code. A domain code may join them when a client must branch on
  it; a core code is never renamed. `AppError`, `InvariantError` and
  `ApiError`, all in `src/core/errors.ts`, are the only classes in app source
  that extend `Error`; `no-error-subclass` enforces it.
- Services in `src/hono/services/` hold the business rules and return
  `Result<T>` for failures their caller should expect (not found, conflict).
  Handlers `unwrap` the result, which returns the data or throws the `AppError`.
- Middleware short-circuits by throwing, never by writing a response through
  its context (`c.json`, `c.text`, `c.body`, `c.html`, `c.newResponse`) or
  returning a `Response` it built.
- **Lint (#44, point 9; 2026-12-17).** `no-raw-throw` (app source, tests
  exempt) reports `throw new Error(…)` and `throw Error(…)` with any
  arguments, and the same for the built-in subclasses (`TypeError`,
  `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`,
  `AggregateError`). **(2026-12-17)** It also reports the class reached
  through `globalThis`, `self` or `window` (`throw new globalThis.Error(…)`).
  `no-error-subclass` (app source except the errors
  module, tests exempt) reports a class that extends `Error`, a built-in
  subclass, or one of the template's own error classes (`AppError`,
  `InvariantError`, `ApiError`, `HTTPException`). **(2026-12-17)** The same
  qualified forms count (`extends globalThis.Error`). `no-then-chains`
  (everywhere). In Hono templates, `no-middleware-json-response`
  (`middleware/` except `error-handler.ts`) reports any response a
  middleware writes through its context, whatever the context is named
  (`c`, `ctx`, `context: Context`), with `json`, `text`, `body`, `html` or
  `newResponse`, and **(2026-12-17)** a middleware that returns
  `new Response(…)` or `Response.json(…)` itself; a `Response` built as an
  `HTTPException`'s `res` stays allowed. A middleware is a function of two
  parameters, the context first; a context named `c` is reported in any
  function there, one parameter or two (`async (c) => c.json(…)`). Biome's
  `noConsole` is an error in app source; a console call that stays is a
  deliberate structured log line (`JSON.stringify`, redacted when it carries
  an error) with a `biome-ignore` naming why. The plugins match syntax, not
  types: an alias of `Error` (`const E = Error`), a base reached another way
  (`extends errors.Base`), or a middleware whose context is destructured
  passes them, and review owns those. Each plugin calls
  `register_diagnostic`, and `src/biome-plugins.test.ts` proves it reports on
  a probe of every form it covers and stays silent on the allowed forms.
  Here "app source" is `src/`; tests are `*.test.ts`, `*.test.tsx` and the
  test helpers `*.fixture.ts`; the errors module is `src/core/errors.ts`;
  `middleware/` is `src/hono/middleware/`.
  The deliberate lines here, each with its own `biome-ignore`: the logging
  module's two (`logUnhandledError` and `logHealthCheckFailure` in
  `src/core/unhandled-error.ts`), and the demo server function's and
  middleware's (`src/core/functions/example-functions.ts`,
  `src/core/middleware/example-middleware.ts`), whose page tells the reader
  to watch the server log. The readiness check writes no line of its own
  any more, and the seed's `seed_failed` line is in `scripts/seed.ts`,
  outside app source, where `noConsole` is off.

## Context

Before this change, handlers caught Postgres errors and threw `AppError`
themselves, and `apiHono.onError` rendered `{ error, code, field? }`. Three
things were wrong with that:

- **No correlation.** An error body gave a user nothing to quote that matched a
  log line.
- **Hono's own middleware broke.** Any `HTTPException`, including the 401 from
  `bearerAuth`, fell through to the generic 500. A test reproduced it before
  the fix.
- **Rules lived in handlers.** `PUT /api/clients/:id` with a taken email
  returned a 500, because only the `POST` handler checked for a unique
  violation. A test reproduced that too.

Server functions had no boundary. An error one threw reached the browser as
`new Error(message)`: `ShallowErrorPlugin` serializes the message of any
`Error`, so an `AppError` lost its `code`, `status` and `field`, and a
`DrizzleQueryError` sent its SQL. `listClients` guarded itself with a
`try`/`catch` that logged and rethrew; a server function without one leaked
the database's message.

The lint plugins in `.biome-plugins/` were rewrite-only (`=> .`) and never
reported anything. `src/error-classes.test.ts` was the only real enforcement of
"no bare `Error`".

## Alternatives considered

- **Copy hono-on-cf exactly: a `resultToResponse` per handler file that writes
  the error JSON.** Rejected. It makes two error renderers. In hono-on-cf the
  service failures it renders are `{ error, code }`, without `requestId`.
  `unwrap` throws the `AppError` instead, so every failure reaches the same
  renderer, and the `requestId` and the shape stay in one place.
- **`zValidator` from `@hono/zod-validator`**, as hono-on-cf uses. Rejected. Its
  default hook answers with Zod's `safeParse` result, not
  `{ error, code, field, requestId }`. The frontend's forms read `field` to put
  the message under the right input. `parseRequest` and `parseJsonBody` stay.
- **Return `err.message` on a 500**, as hono-on-cf's handler does. Rejected. A
  `DrizzleQueryError`'s message is `"Failed query: <SQL>\nparams: <values>"`,
  so it would send the client the SQL and the row's values. The message is
  logged and the client gets "Internal server error".
- **A hand-written request-id middleware**, as hono-on-cf has. Rejected in
  favour of Hono's built-in one. hono-on-cf echoes any incoming `X-Request-Id`
  as it came. The built-in one accepts at most 255 characters from `[\w\-=]`
  and replaces anything else, so a caller cannot inject into the response
  header or the log line.
- **Drop `ApiError`**, as hono-on-cf's rules say ("don't add an `ApiError`
  class"). Rejected. hono-on-cf's API has no frontend in the same app. Here the
  React side branches on the API's status, code and field, and shows the
  `requestId` under a whole-form error.
- **Log `c.req.path` or `c.req.routePath`.** Rejected. The path carries ids
  and the query. `c.req.routePath` is deprecated in Hono 4.13 and, for an
  error thrown in a `createHono` middleware, names the middleware's `/*`
  pattern, not the endpoint's.
- **Log the record object itself, as saas-on-cf does.** Rejected.
  `src/core/structured-logging.test.ts` requires every server-side `console`
  call to wrap its payload in `JSON.stringify`.
- **Redact short secret values too.** Rejected. A 4-character username such as
  `neon` would turn every mention of the provider into `[redacted]`.
- **Replace the secrets one after another, longest first**, as this template
  did until 2026-12-17. Replaced. Once one secret is replaced, an overlapping
  second no longer matches, and its tail reaches the log.
- **Leave a failed query's parameters in the log**, as before 2026-12-17.
  Rejected. They are what the caller sent (emails, tokens): the same data the
  record keeps out by never holding the URL, headers or body.
- **Log an `AppError` whose status is 5xx.** Rejected by the owner on
  2026-12-17, for all four templates: an `AppError` with a 400–599 status is
  an answer the code chose to give. An unexpected failure is any other error,
  an `AppError` with any other status, or an `HTTPException` of 500 or more.
- **Answer an `AppError` with whatever status it carries**, as this template
  did until 2026-12-17 (saas-on-cf and hono-on-cf answered 500 with its
  message, unlogged). Rejected by the owner on 2026-12-17, for all four
  templates: a status outside 400–599 means the code is wrong, so it is
  handled like an `InvariantError`, as astro-on-cf already did.
- **Leave a thrown value that is not an `Error` to Cloudflare**, as the Hono
  templates did until 2026-12-17. Rejected by the owner: its 500 carries no
  `requestId` and nothing is logged.
- **Log the whole cause chain, stacks included**, or no cause at all, as
  before 2026-12-17. The owner chose the cause's name, message and code, one
  level deep: that holds the database's reason and SQLSTATE, which Drizzle's
  message never does, and nothing a stack would add.
- **A log line of its own for the readiness check and the seed**, as this
  template had until 2026-12-17 (`db health check failed` with the message
  as a string, and the seed's raw error). Replaced by one `health_check_failed` and one
  `seed_failed` line whose `error` is the record's, so a cause and a
  redaction rule are not dropped by one line and kept by another.
- **Log the error in the root catch boundary**, as `DefaultCatchBoundary`
  did until 2026-12-17. Rejected: it renders on the server too, where the
  line is neither JSON nor redacted; a server function's failure is already
  one record.
- **Leave out an `AppError`'s empty `field`**, as this template did until
  2026-12-17. Rejected by the owner on 2026-12-17, for all four templates:
  `field: ""` is a string, and an `HTTPException`'s prepared `""` was already
  kept, so the body's `field` follows one rule whatever threw.
- **`"Request failed"` as an `HTTPException`'s last fallback, whatever its
  status**, as this template did until 2026-12-17. Replaced by the status text
  that saas-on-cf and hono-on-cf answered with for the table's statuses, one
  table for all three Hono templates since then, so a bare
  `HTTPException(401)` reads `Unauthorized` in each.
- **Pass `neon()`'s error on for invalid settings, as the error or its
  `cause`** (#51). Rejected. Its message is the whole connection string, and a
  password under 8 characters would reach the log in clear.
- **Fail invalid database settings in `src/server.ts`, on every request**
  (#51). Rejected. `/api/health/live` and every page that needs no database
  would fail with them, and the entry would need a second place that writes
  error bodies.
- **A `try`/`catch` in each server function**, as `listClients` had. Rejected.
  The one a new server function forgets sends a raw database message to the
  browser.
- **Server functions return `Result<T>`** instead of throwing across the
  boundary. Kept as the fallback only, should Start stop putting app adapters
  ahead of `ShallowErrorPlugin`: it changes every server function's signature.
- **Keep a `requestId` an `AppError` already has**, so an outer server
  function's boundary does not replace the inner one's. Rejected. An `AppError`
  kept in a module constant would carry the first request's id forever. One id
  per request, read by every boundary, needs no such exception.
- **Forbid promises, async iterables and streams in a server function's
  result**, by a lint rule (#52). Rejected by the owner: deferred data and
  streaming stay usable, guarded.
- **Leave sync iterables alone, with a note in the docs** (#56). Rejected by
  the owner: seroval reads one while it sends the result, so its throw would
  reach the browser raw; it is guarded like an async one.
- **A list of the iterables seroval sends by their class, written from what
  it should do** (#56). Rejected: the list follows seroval's parse order in
  its code, and a test checks each row against seroval, so an upgrade that
  changes it fails a test instead of leaking.
- **Wrap a deferred source in place**, in the containers the handler returned
  (#52). Rejected. An object a handler returns from a cache would be changed
  for every later request, its sources wrapped again under the first
  request's id; a frozen one would throw.
- **Start's `.validator(Schema)`.** Rejected. A failed Zod schema throws a plain
  `Error` whose message is the JSON of every issue, which the boundary has to
  treat as unexpected: a logged 500 for a user's typo.
- **Keep throwing `AppError` from handlers, with no service layer.** Rejected.
  Expected failures would stay invisible in signatures, and rules would keep
  being duplicated per handler, which is how the `PUT` 409 was missed.

## Why

The `requestId` that a user can read off an error body is the same one in the
`X-Request-Id` header and in the logged line. That turns "it failed" into a
single log search. It only holds if every error body passes through one
renderer, which is why `unwrap` throws rather than rendering. The same reason
makes middleware throw, and a plugin enforces it because nothing else would
notice a middleware returning its own JSON.

The service's `Result<T>` keeps the expected failures in its signature, where
the next endpoint author sees them. `unwrap` keeps that from costing the handler
a branch on every call.

## Trade-offs accepted

- **`unwrap` throws.** A failure travels as a return value only from the service
  to the handler. Past that, it is an exception. The type documents the
  failure; it does not make the handler pattern-match on it.
- **A caller chooses its own `requestId`.** A well-formed `X-Request-Id` is
  trusted, so a client can reuse or collide ids in logs. It is a correlation
  aid, not an audit identifier.
- **A server function's unexpected failure reads "Internal server error"**,
  where `listClients` used to say "Failed to fetch clients". The `requestId` on
  the error is what ties it to the log.
- **A deferred source inside anything the walk does not follow reaches the
  browser raw** when it fails: a promise held by a class instance, a `Map` key,
  a `RawStream`. The walk follows what Start serializes as data; a server
  function that needs a deferred value puts it in a plain container.
- **A value seroval cannot send gets past `serverFnErrors`** (#63). Start
  serializes a result after the boundary returned, so what seroval raises
  there has no `unhandled_error` record and no `requestId`, and nothing in
  it is redacted. Observed with Start 1.170 and seroval 1.9, under
  `pnpm dev`:
  - `pnpm types` rejects a handler that returns a function, a `URL`, a
    `WeakMap`, a `Symbol()` or an instance of a class with methods, also as
    a promise's value. Such a value gets through only by a cast or a looser
    type.
  - `pnpm types` accepts an instance of a class that holds only data
    (`class Money { amount = 1 }`), which seroval cannot send either.
  - In the first record, the call fails. Start answers it itself: it writes
    the raw error with `console.error(error)`, the value it could not send
    included, and the browser gets a plain `Error` with seroval's message
    (`The value [object Object] of type "object" cannot be
    parsed/serialized.`).
  - Arriving later (a promise's value, an async iterable's item, a stream's
    chunk), it breaks off sending the result. The response ends there, with
    no error for the client to read: a promise it still holds stays
    pending. Start logs nothing; workerd prints an `Uncaught exception`
    line.
  - A getter that throws where the walk does not read it (in a `Map` key,
    or only on its second read) fails the same way. Its message, which may
    hold anything the getter puts in it, reaches that log line and the
    browser as it is.
  - A `Float16Array` cannot be sent (#64): seroval takes it for a typed
    array and has no tag for it (`Unknown TypedArray detected`), so it
    fails as any value seroval cannot send does. The boundary leaves it
    alone, with no work-around (the owner's decision). `pnpm types` rejects
    a handler that returns one; copy its numbers into an array.

  Accepted by the owner: a trial serialization in the boundary would
  serialize every result twice, for a case no server function here has. So
  return plain objects (copy a class instance into one), and on a call that
  fails with `cannot be parsed/serialized`, look at what the handler
  returns. Decide differently when a server function returns values whose
  type the compiler cannot check, such as cast or third-party objects.
- **The adapter depends on Start's plugin order**, which is Start's internal
  choice. The round-trip test fails if an upgrade (#43) changes it.
- **A secret shorter than 8 characters reaches the log in clear** when a driver
  echoes it, and so does any secret not declared in `secrets.required`.
  Redaction is a net for a driver echoing its credentials, not a guarantee.
  Invalid database settings never put one in a message: their error is fixed
  text (#51).
- **A stack that does not hold a failed query's message verbatim loses every
  frame after its `params: `**, since where the parameters end is unknown.
  Any text that holds `Failed query: ` and then `\nparams: ` loses what
  follows, whatever wrote it.
- **Lint scope has gaps.**
  - `no-raw-throw` does not cover the root `drizzle-*.config.ts` files,
    `scripts/` or the test helpers (`*.fixture.ts`). It knows a class by its
    name where it is thrown, bare or on `globalThis`, `self` or `window`
    (2026-12-17), so an alias (`const E = Error; throw new E()`) and an
    `Error` built first and thrown later (`const e = new Error(); throw e`)
    pass.
  - `no-error-subclass` knows the base class by its name too, bare or on
    the global object: an alias or a base reached another way
    (`extends errors.Base`) passes.
  - `no-middleware-json-response` only sees `src/hono/middleware/`, so
    middleware written inline in an endpoint file is not checked. It knows a
    middleware by its shape, two parameters, the context first (2026-12-17),
    and a context named `c` in any function, so `async (c) => c.json(…)` and
    a one-parameter helper `(c) => c.text(…)` are reported, while one whose
    context has another name (`(ctx) => ctx.json(…)`) passes, and so do
    a middleware whose context is destructured (`async ({ json }, next)`),
    one that assigns `c.res`, and a two-parameter helper that is no
    middleware but returns `Response.json()` (it is reported) are review's.
    A `Response` built for an `HTTPException`'s `res` is allowed, whether a
    one-parameter helper returns it or it is built where it is thrown.
  - `noConsole` yields to a `biome-ignore`; review keeps those to deliberate
    JSON log lines.
  - Nothing but review keeps a service from throwing an `AppError` it should
    return.
  - `@ts-expect-error` and `TODO` comments are not enforced: Biome's
    `noTsIgnore` covers only `@ts-ignore`, and Grit cannot match comments. The
    deleted `no-ts-ignore`, `no-as-any` and `no-todo-comments` plugins never
    reported, so nothing that worked was lost. `as any` is still caught, by
    `noExplicitAny`.

## Decide differently when

- **The API's callers are external machines with a published error schema.**
  `zValidator` with a custom hook that throws `AppError` would then cost
  nothing, and buys you `c.req.valid()` typing.
- **A proxy in front of the Worker passes untrusted `X-Request-Id` headers on,
  and log correlation must be tamper-proof.** Stop trusting the caller's id.
  `headerName: ""` makes `requestId()` ignore the incoming header, but it also
  stops the middleware echoing `X-Request-Id`, so set that response header
  yourself.
- **A service grows a failure the handler must branch on** (e.g. "created"
  versus "already existed"). Match on `result.ok` in that handler rather than
  widening `unwrap`.

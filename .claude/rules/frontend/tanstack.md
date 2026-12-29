---
paths:
  - "src/routes/**"
  - "src/components/**/*.{ts,tsx}"
  - "src/core/**/*.ts"
  - "src/integrations/**"
  - "src/router.tsx"
  - "src/start.tsx"
---

# TanStack Rules (Start, Router, Query)

## Server Functions

`createServerFn` in `src/core/functions/`. Middleware attaches with `.middleware([...])` (`example-functions.ts`).

- **Validate with `parseRequest`** (`@/hono/validation`) inside `.validator()` (Start 1.169 removed `.inputValidator()`), typing the parameter as the schema's input so callers' `data` stays type-checked. Bad input then throws a 400 `VALIDATION` `AppError` with its `field`. Never `.validator(Schema)`: it throws a plain `Error` holding every issue as JSON, which the boundary logs and turns into a 500.
- **Never export a validator (or anything but server functions) from a server-function file.** Start's compiler drops what `.validator()` is given from the client bundle, but an export of the file stays and ships Zod and `parseRequest` to the browser (`pnpm budget` fails). A validator you name, to test it, goes in a module of its own: `validateExampleInput` in `example-input.ts`, used by `example-functions.ts`.
- **Throw `AppError` for an expected failure** (not found, conflict); the client gets it as an `AppError` with `code`, `status`, `field` and `requestId`.
- **No `try`/`catch` of their own.** `serverFnErrors`, registered in `src/start.tsx`, wraps every server function: it passes an `AppError` (with `requestId`), `redirect()`, `notFound()` and a `Response`, and logs anything else once and replaces it with a 500 `INTERNAL` `AppError`. See `docs/decisions/error-handling.md`. The one exception is a value seroval cannot send (next bullet).
- **Return plain data.** `pnpm types` rejects a function, a `URL` or an instance of a class with methods in a result, but accepts an instance of a data-only class (`class Money { amount = 1 }`), which seroval cannot send either: the call fails at run time with `cannot be parsed/serialized`, after `serverFnErrors` returned, so with no `requestId`, no `unhandled_error` record and nothing redacted. Copy a class instance into a plain object, and a `Float16Array`, which seroval refuses, into an array. See "Trade-offs accepted" in `docs/decisions/error-handling.md`.
- **Authenticate each one.** A server function is a public endpoint that never passes through Hono, so nothing attached to `createHono()` protects it. Write a `createMiddleware({ type: "function" })` that throws an `UNAUTHORIZED` `AppError`, and attach it with `.middleware([...])`, or to all of them in `functionMiddleware` in `src/start.tsx`, after `serverFnErrors`.
- **Keep `createCsrfMiddleware` in `requestMiddleware`** (`src/start.tsx`). Start adds it itself only in an app without a start file, so without that line any site can call every server function with the visitor's cookies. It answers 403 to a call from another origin or one that names none; only `pnpm dev` warns when it is missing. A webhook or another site's call belongs in `/api`, not in an exception here.
- **A result may deliver later, guarded.** A promise (deferred data), an async iterable, a sync iterable or a `ReadableStream` in the returned value, in arrays, plain objects, `Map` values or `Set` members at any depth, is wrapped by `serverFnErrors`: its rejection, throw or stream error is handled like a throw, under the call's `requestId`. A sync iterable is any object seroval reads through `Symbol.iterator` while it sends the result (a generator, a plain object or class instance with the method); what seroval sends by its class (an array, `Map`, `Set`, a typed array, a string) is left as it is; a result may hold several iterables. A getter the walk reads that throws is handled like a throw too: the call rejects with the 500 `INTERNAL` `AppError`. Values, items and chunks arrive unchanged (an item that is a promise stays one); cancelling a stream or ending an iterator early stops the source, and a generator's wrapper, async or sync, can still be stepped on the server. An async iterable's wrapper keeps what its source has (#57): its own properties, walked; the well-known symbols seroval sends, a `Symbol.iterator` beside `Symbol.asyncIterator` called on the source and guarded too (a class reading a private field works); and its `Symbol.asyncDispose`, called on the source, so `await using` on the server takes it. An array with `Symbol.asyncIterator` stays an array. An async iterable whose `[Symbol.asyncIterator]()` fails in a value sent later (a promise's value, a stream's chunk) fails only reading it, under one record; with the first record it fails the call. The walk leaves alone a value inside anything else (a class instance that is no such iterable, a `Map` key, a `RawStream`, a `Response`'s body): a source there that fails reaches the browser raw, so keep deferred values in plain containers.

```ts
import { createServerFn } from '@tanstack/react-start'
import type { z } from 'zod'
import { getClient, IdParamSchema } from '@/db/client'
import { parseRequest } from '@/hono/validation'

export const getClientFn = createServerFn({ method: 'GET' })
  .validator((input: z.input<typeof IdParamSchema>) => parseRequest(IdParamSchema, input))
  .handler(({ data }) => getClient(data.id))
```

## File-Based Routing

- Routes in `src/routes/`; `__root.tsx` is the root layout
- `$param` for dynamic segments; a pathless layout is `_name.tsx` with its children in `_name/`
- `routeTree.gen.ts` is generated by `pnpm dev` / `pnpm build` — a hook blocks editing it

## Data Loading (house pattern)

Follow `src/routes/clients.tsx` + `src/components/clients/clients-query.ts`:

1. `queryOptions` next to the component, `queryFn` calling a server function and passing `signal`
2. The route `loader` primes the cache: `await queryClient.query(clientsQueryOptions(page))`, the page coming from the URL through `validateSearch` and `loaderDeps`
3. The component reads it with `useSuspenseQuery(clientsQueryOptions(page))` — not `Route.useLoaderData()`
4. Mutations `void queryClient.invalidateQueries({ queryKey: CLIENTS_QUERY_KEY })` in `onSuccess`: `void` because it never rejects and nothing waits for the refetch

SSR dehydration/hydration is wired once by `setupRouterSsrQueryIntegration` in `src/router.tsx`; don't hydrate by hand. One key prefix per domain (`['clients']`), so invalidating the prefix refreshes every query under it.

## Search Params Callbacks

`validateSearch` schemas with `.default()` make output fields required, but `prev` in a `navigate({ search })` callback has them optional. Spell out fallbacks:

```ts
navigate({
  search: (prev) => ({ limit: prev.limit ?? 20, offset: prev.offset ?? 0, ...updates }),
})
```

## Forms & Mutations

See `form-patterns.md`.

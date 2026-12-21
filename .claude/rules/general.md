# Universal TypeScript Rules

Biome and `tsc` already enforce: no explicit `any` (`noExplicitAny`), no `@ts-ignore` (`noTsIgnore`), guarded index access (`noUncheckedIndexedAccess`), no `throw new Error(…)` or `throw Error(…)` with any arguments, nor of a built-in subclass (`TypeError`, `RangeError`, …), bare or on `globalThis`, `self` or `window`, in `src` outside tests and `*.fixture.ts` helpers (`no-raw-throw` plugin), no class extending `Error`, a built-in subclass, `AppError`, `InvariantError`, `ApiError` or `HTTPException`, bare or on the global object, outside `src/core/errors.ts` (`no-error-subclass` plugin), no `.then()` chains (`no-then-chains` plugin), no promise left unhandled (`noFloatingPromises`: `await` it, return it, or put `void` before one that cannot reject), no response a middleware (a function of two parameters, the context first) writes through its context, whatever it is named (`c.json`, `ctx.text`, `context.body`, `.html`, `.newResponse`), nor through a context named `c` in any function, one parameter or two, and no `new Response(…)` or `Response.json(…)` it returns, in `src/hono/middleware/` except `error-handler.ts` (`no-middleware-json-response` plugin), no `console` call in app source (`noConsole`, an error; only a deliberate JSON log line carries a `biome-ignore`: `logUnhandledError`, `logHealthCheckFailure` and the demo's). Fix the cause; never silence them.

## Type Safety

- Prefer `unknown` over `any` (Biome rejects `any`), narrow with type guards
- Use `satisfies` for type-safe object literals with inference
- Use `as const` for readonly literal types
- Prefer discriminated unions over boolean flags — `Result<T>` in `src/core/errors.ts` is the model

## Indexed Access

`noUncheckedIndexedAccess` is on: `array[i]` and `record[key]` are `T | undefined`. Use `for...of` when the index isn't needed, destructure (`const [first] = rows`), or guard. Don't silence it with `!`.

## Error Handling

Throw a named class from `src/core/errors.ts`, never a bare `Error` or a built-in subclass — which class when is in `error-handling.md`. The plugins match syntax, not types: an alias of `Error` (`const E = Error`), a base reached another way (`extends errors.Base`), an `Error` built first and thrown later, or a middleware whose context is destructured break the same rules unreported, and review owns those. No class outside `src/core/errors.ts` extends `Error`.

## Naming

- Interfaces and types: `PascalCase` (no `I` prefix)
- Functions/variables: `camelCase`
- Constants: `UPPER_SNAKE_CASE` for true constants
- Files: `kebab-case.ts`
- Explicit return types on public APIs

# Universal Programming Rules

## Bug Fix Workflow

When a bug is reported:
1. Write a failing test that reproduces the bug — do not touch implementation yet
2. Show the failing test and propose a fix — wait for approval
3. Implement the fix — the test should now pass
4. Run full test suite to confirm no regressions

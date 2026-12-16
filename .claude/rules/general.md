# Universal TypeScript Rules

Biome and `tsc` already enforce: no explicit `any` (`noExplicitAny`), no `@ts-ignore` (`noTsIgnore`), guarded index access (`noUncheckedIndexedAccess`), no `throw new Error(...)` in `src` (`no-raw-throw` plugin), no `.then()` chains (`no-then-chains` plugin), no `c.json` in `src/hono/middleware/` (`no-middleware-json-response` plugin). Fix the cause; never silence them.

## Type Safety

- Prefer `unknown` over `any` (Biome rejects `any`), narrow with type guards
- Use `satisfies` for type-safe object literals with inference
- Use `as const` for readonly literal types
- Prefer discriminated unions over boolean flags — `Result<T>` in `src/core/errors.ts` is the model

## Indexed Access

`noUncheckedIndexedAccess` is on: `array[i]` and `record[key]` are `T | undefined`. Use `for...of` when the index isn't needed, destructure (`const [first] = rows`), or guard. Don't silence it with `!`.

## Error Handling

Throw a named class from `src/core/errors.ts`, never a bare `Error` — which class when is in `error-handling.md`.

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

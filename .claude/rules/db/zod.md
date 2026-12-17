---
paths:
  - "src/db/**/*.ts"
---

# Zod Rules (Zod 4)

## Schema Definition

- Define schemas in `{domain}/schema.ts`, export the public ones from `{domain}/index.ts`
- PascalCase ending in `Schema` (`ClientCreateRequestSchema`, `IdParamSchema`)
- Derive types with `z.infer<typeof Schema>`; never restate them as interfaces

Use the Zod 4 top-level formats — the string methods are deprecated:

| Use | Not |
|-----|-----|
| `z.uuid()`, `z.email()`, `z.url()` | `z.string().uuid()`, `.email()`, `.url()` |
| `z.iso.datetime()` | `z.string().datetime()` |
| `A.extend(B.shape)` | `A.merge(B)` |
| `z.flattenError(err)` / `z.treeifyError(err)` | `err.flatten()` / `err.format()` |

Compose with `.extend()`, `.pick()` / `.omit()`, `.partial()`.

## Validation

- At the API boundary, `parseRequest` / `parseJsonBody` (`src/hono/validation.ts`) throw a `VALIDATION` `AppError` — see `api/hono.md`
- Where a caller must branch on failure without try/catch, `safeParse()` and return `Result<T>` from `@/core/errors`, its `AppError` built as `parseRequest` builds it: `VALIDATION`, 400, the first issue's message, `field` its path joined by `.` (`undefined` for an empty path, never `""`)
- Never put Zod's `error.message`, `z.prettifyError()`, `z.flattenError()` or `z.treeifyError()` in a response: the body is `{ error, code, field?, requestId }`

## When Zod vs Interface

| Boundary | Use | Why |
|----------|-----|-----|
| Request input, external API responses | Zod schema + `z.infer` | Runtime data is untrusted |
| Internal module types (no I/O) | `interface` / `type` | Nothing to validate at runtime |

## Server Function Boundary

TanStack Start serializes server function data with seroval: `Date`, `Map`, `Set` survive the trip. Its types reject `unknown`, so never return `z.unknown()` data — use `z.json()` for arbitrary JSON blobs.

## Drizzle

Zod schemas are written by hand, not derived from tables. Domain types come from Zod (`Client = z.infer<...>`); `table.ts` exports the table only.

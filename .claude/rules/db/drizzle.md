---
paths:
  - "src/db/**/*.ts"
---

# Drizzle ORM Rules

## Domain Module Pattern

```
src/db/{domain}/
├── table.ts      # pgTable definition — the table only
├── schema.ts     # Zod schemas and the domain types (see zod.md)
├── queries.ts    # All DB operations
└── index.ts      # Public API (re-exports)
```

`src/db/client/` is the reference. Callers import from `@/db/{domain}`, never from its files.

## Tables

- `pgTable()` with explicit column types; ids as `uuid('id').defaultRandom().primaryKey()`
- Re-export every new table (and any relations) from `src/db/schema.ts` — it is drizzle-kit's schema entry, so a table missing there gets no migration
- Domain types come from Zod. If a query needs a row type Zod doesn't cover, use `typeof table.$inferSelect` / `$inferInsert` rather than restating it

## Queries

- Every query calls `getDb()` — never accept the DB as a parameter
- Filter with `eq()`, `and()`, `or()`; use the SQL-like API (`db.select().from(...)`). The relational API (`db.query.*`) needs the schema passed to `drizzle()` in `src/db/setup.ts`, which it is not
- `.returning()` on mutations; a row it must return is guarded (`if (!row) throw new InvariantError(...)`, as `createClient` does)
- `Promise.all()` for independent queries (`getClients` runs page and count together)

## Migrations

- Never edit generated migration files
- One config and one migrations dir per env: `drizzle-{dev,staging,production}.config.ts`, `src/db/migrations/{dev,staging,production}/`
- `pnpm db:generate:dev` then `pnpm db:migrate:dev` (or `:staging` / `:production`); apply to dev and staging before production

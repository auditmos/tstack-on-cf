---
paths:
  - "src/db/**/*.ts"
---

# Neon Database Rules

## Connection

`src/db/setup.ts` owns it: `@neondatabase/serverless` over HTTP, passed to the `drizzle-orm/neon-http` adapter (why not Hyperdrive: `docs/decisions/database-driver.md`).

- `src/server.ts` calls `initDatabase()` on every request; it is idempotent and caches `db` per Worker isolate
- Everything else calls `getDb()`, which throws `InvariantError` if the entry never initialised it
- Neon's pooler endpoint goes in `DATABASE_HOST` — no pool config in code

## No Transactions

`neon-http` has no `db.transaction()` — it throws "No transactions support in neon-http driver". For writes that must land together, use `db.batch([...])`, which runs them in one transaction.

## Environment Variables

```bash
DATABASE_HOST="ep-xxx.region.aws.neon.tech/neondb?sslmode=require"   # DB name and SSL params included
DATABASE_USERNAME="neondb_owner"
DATABASE_PASSWORD="npg_xxx"
```

Locally from `.dev.vars`; remote values are set per wrangler env (`docs/release-runbook.md`).

## Seeds

`scripts/seed.ts` (`pnpm db:seed:dev`) inserts with `.onConflictDoNothing()`, so it is safe to re-run.

---
paths:
  - "src/db/**/*.ts"
---

# Neon Database Rules

## Connection

`src/db/setup.ts` owns it: `@neondatabase/serverless` over HTTP, passed to the `drizzle-orm/neon-http` adapter (why not Hyperdrive: `docs/decisions/database-driver.md`).

- `src/server.ts` calls `initDatabase()` on every request; it only records the settings and never throws
- Everything else calls `getDb()`, which connects on first use and caches `db` per Worker isolate. It throws `InvariantError` if the entry never initialised it
- Neon's pooler endpoint goes in `DATABASE_HOST` — no pool config in code
- `connectionString()` (`src/db/connection-string.ts`) is the one builder of the URL, for `setup.ts`, `scripts/seed.ts` and the drizzle configs (they import it by relative path, so it imports nothing from `@/`). It percent-encodes the username and password, appends the host as it is, and refuses a host `new URL` accepts in a `postgres:` URL but not in an `https:` one (`%zz` or `%20` in it, an invalid IPv4 address): `neon()` 1.2 finds those only at the first query, in an error that holds the password
- `connectDatabase()` in the same module opens the Neon connection, for `getDb()` and `scripts/seed.ts`: it replaces any rejection of `neon()`'s with the fixed error, since its message holds the whole string. Never call `neon()` yourself. `connection-string.test.ts` fails if any of the five files writes a URL or calls `neon(` itself

## Invalid Settings

A setting without a value (empty, or a secret never set, which is `undefined` whatever `Env` says), a credential that cannot be encoded (a lone surrogate), a string that is not a valid URL, a host no connection can be opened to, or a string `neon()` rejects fails at the **first `getDb()`**, not in `initDatabase()`: an `InvariantError` with a fixed message naming the three variables and holding no value, with no `cause`. So `/api/health/live` still answers 200, `/api/health/ready` answers 503 `disconnected`, and a route that queries answers the generic 500 with one `unhandled_error` record.

A failed readiness check logs one `health_check_failed` line through `logHealthCheckFailure` (`src/core/unhandled-error.ts`), its `error` the `unhandled_error` record's, cause included: the driver's reason and SQLSTATE, which a Drizzle query error keeps in `error.cause`. Redaction (`logUnhandledError`, `logHealthCheckFailure` and the seed's `seed_failed` line) replaces each secret of 8+ characters both as stored and in its `encodeURIComponent` form, every occurrence found on the original text so overlapping secrets leave no tail; shorter secrets in neither. A failed query's parameters (everything after `params: ` in a Drizzle `Failed query:` message) are redacted too; the SQL stays. See `docs/decisions/error-handling.md`.

## No Transactions

`neon-http` has no `db.transaction()` — it throws "No transactions support in neon-http driver". For writes that must land together, use `db.batch([...])`, which runs them in one transaction.

## Environment Variables

```bash
DATABASE_HOST="ep-xxx.region.aws.neon.tech/neondb?sslmode=require"   # DB name and SSL params included
DATABASE_USERNAME="neondb_owner"
DATABASE_PASSWORD="npg_xxx"
```

Locally from `.dev.vars`; remote values are set per deployed Worker (`docs/release-runbook.md`). Store them **raw**, never percent-encoded: a `/` or `#` in the password is fine as it is, and `%2F` would be read as the three characters `%2F`.

## Seeds

`scripts/seed.ts` (`pnpm db:seed:dev`) inserts with `.onConflictDoNothing()`, so it is safe to re-run. A failure, missing `DATABASE_*` settings included, writes one `{ message: "seed_failed", error }` line to stderr, redacted with `process.env`, and exits 1; never the raw error.

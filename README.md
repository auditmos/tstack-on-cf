# TanStack Start on Cloudflare

*AI agent index: [llms.txt](./llms.txt)*

A production-ready **template** for building full-stack React apps on Cloudflare Workers. Ships with TanStack Start (SSR + file-based routing), a Hono API layer, Neon Postgres via Drizzle ORM, Zod validation, Shadcn/UI, and a strict Biome + Vitest toolchain.

Use it as the starting point for your next project — clone it, rename it, wire up your database, and start shipping.

[![TanStack Start on Cloudflare](https://img.youtube.com/vi/TWWS_lo4kOA/0.jpg)](https://www.youtube.com/watch?v=TWWS_lo4kOA)

## Using this Template

1. Click **Use this template** on GitHub (or `gh repo create --template`).
2. `pnpm install`.
3. `pnpm run init-project` — prompts for a kebab-case project name, sets it in `package.json` and `cloudflare.config.ts`, and creates `.env` and each environment's secrets file (`.dev.vars`, `.dev.vars.staging`, `.dev.vars.production`) from its `.example`. Idempotent — re-runnable, never overwrites filled-in files. The script's "Next steps" output lists every field that still needs a value.
4. Provision a Neon database and fill `DATABASE_HOST/USERNAME/PASSWORD` in `.dev.vars` (and the staging / production variants when you deploy them).
5. Run `pnpm db:migrate:dev && pnpm dev`.
6. Model your own domain, then remove the two demos: [Remove these on project start](#remove-these-on-project-start) names every file to delete or edit.

See [Quick Start](#quick-start) below for the dev-loop commands.

> **Before you deploy anything:** the demo API is public unauthenticated CRUD. Read [Security posture](#security-posture).

## Remove these on project start

The following files exist purely to demonstrate the server-function + middleware wiring. Only the home page uses them — delete them as soon as you start modelling your own domain so they don't linger in the import graph or your search results:

- `src/core/middleware/example-middleware.ts`
- `src/core/functions/example-functions.ts`
- `src/core/functions/example-input.ts`
- `src/components/demo/middleware-demo.tsx`
- `src/components/demo/index.ts`

Delete the `*.test.ts` files beside them too, and take `MiddlewareDemo` out of `src/routes/index.tsx`, or the build fails.

### The clients demo

The clients demo is the worked example of a domain: a table, its API and a page. Build your first domain beside it, then delete it, along with the tests beside these files:

- `src/db/client/`
- `src/hono/api/clients.ts`
- `src/hono/services/client-service.ts`
- `src/core/functions/client-functions.ts`
- `src/components/clients/`
- `src/routes/clients.tsx`

Then edit the files that still use it:

| File | Change |
| ---- | ------ |
| `src/hono/api.ts` | Drop the import and the `/clients` mount |
| `src/db/schema.ts` | Export your own tables instead |
| `scripts/seed.ts` | Insert rows into your own table |
| `src/components/landing/hero-section.tsx` | Link the button to your own page |
| `scripts/check-bundle-budget.ts` | Swap the `/clients` limit for your own page's |
| `src/server.worker.test.ts` | Send the `/api/clients` requests to an endpoint of yours that queries the database |

`pnpm db:generate:dev` then writes the migration that drops the `clients` table.

### Check the result

Run `pnpm build`, `pnpm types`, `pnpm test` and `pnpm knip`, which names whatever nothing uses any more. The tests that still fail are the ones checking this README, wherever it names a file you deleted. Update or delete those passages. Two go together with their tests: these sections with `src/readme-demo-cleanup.test.ts`, and the server function examples with "README server function snippets" in `src/readme-truth.test.ts`.

## Why this template

- **Edge-first** — single `src/server.ts` entrypoint that routes `/api/*` to Hono and everything else to TanStack Start, all running on Cloudflare Workers.
- **Type-safe end-to-end** — strict TypeScript, Zod at every boundary, domain types inferred from the Zod schemas, typed Cloudflare `Env` inferred from `cloudflare.config.ts`.
- **Deep modules** — domain-oriented layout (`src/db/{domain}/`, `src/hono/api/{name}.ts`) with narrow public APIs. See `.claude/rules/deep-modules.md`.
- **Batteries included** — error infrastructure, Neon + Drizzle migrations, Shadcn/UI, TanStack Query SSR hydration, Vitest, Biome, knip, semantic-release, taze.
- **Agent-friendly** — project rules in `.claude/rules/` activate automatically based on the files you touch.

## Quick Start

```bash
# Install dependencies, and generate Env and the runtime types
pnpm install

# Copy env template and fill in your Neon credentials
cp .dev.vars.example .dev.vars

# Run migrations against your dev database
pnpm db:migrate:dev

# Start the dev server
pnpm dev
```

The app runs on http://localhost:3000. API endpoints are served under `/api/*`. `PORT=3111 pnpm dev` picks another port; a taken port fails instead of moving to the next one.

### Named local URLs

Optional: `pnpm dev:portless` serves the app at `https://<name>.localhost` through [portless](https://portless.sh), with the API under `/api/*`. `<name>` is the `package.json` name that `pnpm run init-project` sets. Several projects can then run at once without port clashes.

- **First run:** the first run on a machine asks for `sudo`, because the proxy listens on port 443, and adds a local certificate authority to the system trust store.
- **Bypass:** `PORTLESS=0 pnpm dev:portless` runs the plain dev server on its usual port. So does `pnpm dev`, which never uses portless.
- **Undo:** `pnpm exec portless clean` removes the certificate authority and portless's state, for every project on the machine.
- **Worktrees:** a linked git worktree gets `https://<branch>.<name>.localhost`, where `<branch>` is the last `/` segment of its branch.

A linked worktree does not get the gitignored secrets files. Run `pnpm install` and `pnpm run init-project` there and fill in the files, or copy them from the main checkout.

## Scripts

| Script | Purpose |
|--------|---------|
| `pnpm dev` | Dev server on port 3000, or on `PORT` (Vite + Cloudflare plugin) |
| `pnpm dev:portless` | Dev server at `https://<name>.localhost` (opt-in, see [Named local URLs](#named-local-urls)) |
| `pnpm build` | Optimised build of the `dev` Worker |
| `pnpm budget` | Check per-route Brotli limits after a build |
| `pnpm preview` | Preview the last build locally |
| `pnpm build:{staging,production}` | Build for a specific env (`--mode staging` / `--mode production` picks the Worker in `cloudflare.config.ts`) |
| `pnpm deploy:{dev,staging,production}` | Build that environment's Worker and deploy the build with `cf` |
| `pnpm cf-typegen` | Regenerate `Env` and the runtime types after changing `cloudflare.config.ts` (gitignored; `pnpm install` generates them too) |
| `pnpm test` / `pnpm test:watch` / `pnpm test:coverage` | Vitest |
| `pnpm types` | `tsc --noEmit` type-check |
| `pnpm lint` / `pnpm lint:fix` | Biome check / auto-fix |
| `pnpm knip` | Detect unused files, deps, and exports |
| `pnpm db:generate:{dev,staging,production}` | Generate Drizzle migrations for each env |
| `pnpm db:migrate:{dev,staging,production}` | Apply migrations to each env |
| `pnpm db:pull:{dev,staging,production}` | Pull schema from existing DB |
| `pnpm db:studio` | Open Drizzle Studio against dev |
| `pnpm db:seed:{dev,staging,production}` | Run `scripts/seed.ts` against each env |
| `pnpm deps` / `pnpm deps:update` | Check / apply dependency updates via taze |
| `pnpm deps:report --dry-run` | List the major upgrades the weekly update leaves behind (the monthly `Deps report` job keeps them in one issue) |
| `pnpm release` | semantic-release |

All `db:*` scripts load secrets via `@dotenvx/dotenvx` from `.dev.vars`, `.dev.vars.staging`, or `.dev.vars.production`.

Knowing the deploy scripts is not the same as knowing the order to run them in. Releasing is a manual procedure by decision, and the [Release & rollback runbook](docs/release-runbook.md) is that procedure: migrate, build, deploy and verify per environment, plus how to ship to a fraction of traffic first and how to get back to a working version.

## Project Structure

```
src/
├── server.ts                  # CF Workers entry — routes /api/* → Hono, rest → TanStack Start
├── start.tsx                  # Start options: server-function CSRF check and error boundary, AppError adapter
├── router.tsx                 # TanStack Router instance
├── routes/                    # File-based routes (auto-generates routeTree.gen.ts)
│   ├── __root.tsx
│   ├── index.tsx
│   └── clients.tsx
├── components/
│   ├── ui/                    # Shadcn primitives (do not edit manually)
│   ├── landing/               # Landing page sections
│   ├── navigation/            # App navigation
│   ├── theme/                 # Theme provider / toggle
│   ├── demo/                  # Server-function demo on the home page
│   └── clients/               # Feature components
├── core/
│   ├── errors.ts              # AppError, ApiError, InvariantError, Result<T>, isUniqueViolation
│   ├── unhandled-error.ts     # The redacted log record of an unexpected error
│   ├── functions/             # TanStack server functions
│   └── middleware/            # Server-function middleware
├── db/
│   ├── setup.ts               # initDatabase / getDb singleton
│   ├── connection-string.ts   # The one builder of the connection string
│   ├── index.ts               # Public DB module API
│   ├── schema.ts              # Re-exports all tables
│   ├── migrations/dev/        # Drizzle migrations (staging/production on demand)
│   ├── client/                # Domain: clients (table, queries, zod schema)
│   └── health/                # Domain: health check query
├── hono/
│   ├── factory.ts             # Typed Hono factory with CF Bindings
│   ├── validation.ts          # parseRequest, parseJsonBody → VALIDATION AppError
│   ├── api.ts                 # Router: requestId, catchNonError, onError, notFound, endpoint mounts
│   ├── api/
│   │   ├── health.ts
│   │   └── clients.ts         # REST CRUD for clients — thin handlers
│   ├── services/
│   │   └── client-service.ts  # Business rules; returns Result<T>
│   └── middleware/
│       └── error-handler.ts   # onErrorHandler — the API's one error renderer; catchNonError
├── integrations/tanstack-query/
├── lib/
├── utils/
└── styles.css                 # Tailwind v4 entry
```

Path alias `@/*` resolves to `src/*`.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | TanStack Start (Router + Query SSR) |
| UI | React 19, Shadcn/UI (new-york, Zinc), Tailwind CSS v4, Lucide |
| API | Hono on Cloudflare Workers |
| Runtime | Cloudflare Workers (`nodejs_compat`) |
| Database | Neon Postgres + Drizzle ORM (`neon-http`) |
| Validation | Zod 4 |
| Forms | Native `FormData` + TanStack Query mutations; add TanStack Form when a form needs field-level validation (`.claude/rules/frontend/form-patterns.md`) |
| Language | TypeScript (strict) |
| Linter | Biome 2 |
| Testing | Vitest + Testing Library + jsdom |
| Dead-code detection | knip |
| Release | semantic-release |
| Package manager | pnpm 12 |

## Cloudflare Integration

### `cloudflare.config.ts`

```ts
import { bindings, defineConfig } from "cf/config";

// …projectName, which `pnpm run init-project` sets
const secrets = {
	DATABASE_HOST: bindings.secret(),
	DATABASE_USERNAME: bindings.secret(),
	DATABASE_PASSWORD: bindings.secret(),
};

const shared = {
	// …compatibilityDate, which a weekly job bumps
	compatibilityFlags: ["nodejs_compat"],
	entrypoint: "./src/server.ts",
	// …observability
};

export default defineConfig(({ mode }) => {
	switch (mode) {
		// …
		case "dev":
			return {
				worker: {
					...shared,
					name: `${projectName}-dev`,
					workersDev: true,
					previewUrls: true,
					env: {
						...secrets,
						CLOUDFLARE_ENV: bindings.text("dev"),
						SERVICE_NAME: bindings.text<string>(projectName),
					},
				},
			};
		// …"staging" and "production" return their own Worker the same way
	}
});
```

The build evaluates this file for one `--mode` and gets one complete Worker, so nothing is inherited behind your back: what the environments share is spread from `shared` and `secrets`. A build without a mode is an error rather than a guess: Vite would run it as `production`, so `requireMode` in `scripts/vite-guards.ts` stops it unless `--mode production` was typed.

`DATABASE_HOST`, `DATABASE_USERNAME`, and `DATABASE_PASSWORD` are **secrets**: they reach the Worker from a `.dev.vars` file locally and as Worker secrets once deployed (see [Secrets & Environments](#secrets--environments)). `secrets` is the single source of truth for their names. `Env` is inferred from it, so types come out the same on a fresh checkout with no secrets file, and `cf deploy` fails with a named list when one was never set on the Worker.

- There is no Wrangler here. Do not add a `wrangler.jsonc`: nothing reads one beside this file, and a build that finds only a `wrangler.jsonc` fails.
- Prefer `domains` over `triggers.fetch()` routes — see `.claude/rules/cloudflare-deployment.md`.
- Run `pnpm cf-typegen` whenever you add bindings. `pnpm dev` and every build do it too.

Every build includes source maps and `cf deploy` uploads them. Observability is
already enabled above; without them the traces it collects would point at
minified output.

#### Reachability per environment

Stated in the configuration rather than left to platform defaults, so you know
where an environment answers before you deploy it — not after.

| Environment | `workers.dev` URL | Preview URLs | Custom domain |
| ----------- | ----------------- | ------------ | ------------- |
| `dev` | on | on | — |
| `staging` | on | on | commented placeholder |
| `production` | **off** | **off** | commented placeholder |

Production is deliberately unreachable until you fill in its custom domain. The
demo API is public unauthenticated CRUD (see [Security posture](#security-posture))
and a `workers.dev` URL is guessable, so the template will not put that
combination on the internet for you. Uncomment the `domains` line in the
`production` case, or set `workersDev` back to `true` if you actually want the
subdomain.

#### Smart Placement

Present in `cloudflare.config.ts`, commented out. It moves your Worker's execution
towards your database instead of towards your users, which pays off only for a
specific shape of application. [The decision record](docs/decisions/smart-placement.md)
covers when to enable it and how to measure whether it helped — the config
points there rather than repeating it.

### Custom Server Entry (`src/server.ts`)

One fetch handler owns the entire worker: it hands the DB settings to `initDatabase` (the connection is built on first use, once per isolate), then dispatches to Hono or TanStack Start.

```ts
import handler from "@tanstack/react-start/server-entry";
import { initDatabase } from "@/db";
import { apiHono } from "@/hono/api";

export function isApiRequest(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    initDatabase({
      host: env.DATABASE_HOST,
      username: env.DATABASE_USERNAME,
      password: env.DATABASE_PASSWORD,
    });

    const url = new URL(request.url);

    if (isApiRequest(url.pathname)) {
      return apiHono.fetch(request, env, ctx);
    }

    return handler.fetch(request, {
      context: { fromFetch: true },
    });
  },
  // …your Queue consumers and scheduled events
};
```

You can extend this handler with Queue consumers, scheduled events, or Durable Object bindings as your project grows.

### Secrets & Environments

One file per environment, never committed. The Worker and the `db:*` scripts read the same one, and each has a committed `.example` beside it:

| File | Used by |
| ---- | ------- |
| `.dev.vars` | `pnpm dev`, `db:*:dev`, dev's first deploy |
| `.dev.vars.staging` | `db:*:staging`, staging's first deploy |
| `.dev.vars.production` | `db:*:production`, production's first deploy |

```bash
# .dev.vars
DATABASE_HOST="ep-xxx.region.aws.neon.tech/neondb?sslmode=require"
DATABASE_USERNAME="neondb_owner"
DATABASE_PASSWORD="npg_xxx"
```

Each file lists every secret, because they are never merged. `pnpm dev` and every build name the secrets that are missing or empty and the keys `cloudflare.config.ts` does not declare, never a value.

An environment's first deploy uploads its file:

```bash
pnpm deploy:staging --secrets-file .dev.vars.staging
```

It fails when a declared secret is missing from the file, but uploads an empty one as an empty string. So run `pnpm build:staging` before it, and fill in whatever the build names.

After that, `pnpm deploy:staging` keeps what is set, and stops when a secret declared since was never set on the Worker. A single secret is changed by name, and in the file too, because the `db:*` scripts read it there:

```bash
pnpm exec cf workers secrets update DATABASE_PASSWORD --worker <project>-staging --type secret_text
```

> **`pnpm preview` uses the secrets of the build it previews.** After `pnpm build:production` or a production deploy, that is `.dev.vars.production`, so the local preview reads and writes the production database. Run `pnpm build` first to preview against dev.

Never write `DATABASE_*` values into `cloudflare.config.ts` — it declares their names, with `bindings.secret()`.

**Store every secret as its raw value, never percent-encoded.** The app encodes `DATABASE_USERNAME` and `DATABASE_PASSWORD` itself when it builds the connection string (`connectionString` in `src/db/connection-string.ts`, used by the Worker, `scripts/seed.ts` and the drizzle configs), so a password with `/`, `#`, `?`, `%`, `@` or a space works as it is. `DATABASE_HOST` goes in as it is, database name and query included.

> **Before deploying this change** (#51): check every environment for a username or password stored percent-encoded as a workaround, such as `p%2Fw` stored for a password whose middle character is a slash. It is now read as the literal characters `%2F` and no longer authenticates. Look for a `%` followed by two hex digits in your `.dev.vars`, `.dev.vars.staging` and `.dev.vars.production` and wherever you keep the values you uploaded as Worker secrets (Cloudflare will not show a secret back), and store the raw value instead.

Invalid settings (an empty or unset value, or ones that make no valid connection string) fail at the first database use with an error that names the three variables and holds no value: `/api/health/live` still answers 200, `/api/health/ready` answers 503 `disconnected`, and a route that queries answers the generic 500. Logs redact each secret of 8+ characters both raw and percent-encoded, and a failed query's parameters.

## Database (Neon + Drizzle)

The DB module follows the **deep-modules** pattern: every domain has its own folder with a narrow public API.

```
src/db/client/
├── table.ts      # pgTable definition
├── schema.ts     # Zod schemas for input/output
├── queries.ts    # getClients, getClient, createClient, updateClient, deleteClient
└── index.ts      # Public re-exports
```

- `initDatabase()` is called on every request from `src/server.ts` and only records the settings; the first `getDb()` connects, once per Worker isolate.
- Every query calls `getDb()` — never pass the DB as a parameter.
- Inputs are validated with Zod at the API boundary; mutations use `.returning()` to avoid extra round trips.

### Migration Workflow

Each environment has its own Drizzle config (`drizzle-{env}.config.ts`) and migration directory (`src/db/migrations/{env}/`).

#### Migration directories

Only the development directory ships with the template. The others are created
the first time you generate migrations for that environment — there is nothing
to commit until you provision it.

| Environment | Directory | Status |
| ----------- | --------- | ------ |
| `dev` | `src/db/migrations/dev` | In the repository |
| `staging` | `src/db/migrations/staging` | Created by `pnpm db:generate:staging` |
| `production` | `src/db/migrations/production` | Created by `pnpm db:generate:production` |

```bash
# 1. Edit your table definition in src/db/{domain}/table.ts
# 2. Generate a migration for the target environment
pnpm db:generate:dev
pnpm db:generate:staging
pnpm db:generate:production

# 3. Apply it
pnpm db:migrate:dev
pnpm db:migrate:staging
pnpm db:migrate:production

# Pull schema from an existing database
pnpm db:pull:dev

# Seed sample data
pnpm db:seed:dev

# Inspect data
pnpm db:studio
```

Per-env configs (`drizzle-dev.config.ts`, `drizzle-staging.config.ts`, `drizzle-production.config.ts`) all point at `src/db/schema.ts` but write migrations to separate directories, allowing independent migration tracking per environment.

## REST API with Hono

All `/api/*` routes are handled by Hono. Endpoints live in `src/hono/api/` and are mounted in `src/hono/api.ts`. Each endpoint's business rules live in a service in `src/hono/services/`.

### Example: `/api/clients`

A service returns `Result<T>`: its data, or the `AppError` for a failure the caller should expect. It never throws one.

```ts
// src/hono/services/client-service.ts
export async function createClient(data: ClientCreateInput): Promise<Result<Client>> {
  try {
    return { ok: true, data: await clientQueries.createClient(data) };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, error: new AppError("Email already exists", "CONFLICT", 409, "email") };
    }
    throw error;
  }
}
```

The handler validates, calls the service, and `unwrap`s the result. `unwrap` returns the data or throws the `AppError`, so no handler writes error JSON:

```ts
// src/hono/api/clients.ts
import { unwrap } from "@/core/errors";
import { ClientCreateRequestSchema, PaginationRequestSchema } from "@/db/client";
import { createHono } from "@/hono/factory";
import * as clientService from "@/hono/services/client-service";
import { parseJsonBody, parseRequest } from "@/hono/validation";

const clientsEndpoint = createHono();

clientsEndpoint.get("/", async (c) => {
  const pagination = parseRequest(PaginationRequestSchema, {
    limit: c.req.query("limit"),
    offset: c.req.query("offset"),
  });
  return c.json(unwrap(await clientService.getClients(pagination))); // { data, pagination }
});

clientsEndpoint.post("/", async (c) => {
  const data = await parseJsonBody(ClientCreateRequestSchema, c.req);
  return c.json({ data: unwrap(await clientService.createClient(data)) }, 201);
});

export default clientsEndpoint;
```

### Response contract

Every response carries an `X-Request-Id` header: the caller's own, if it is well-formed, else Cloudflare's `cf-ray`, else a UUID.

| Outcome | Status | Body |
|---------|--------|------|
| One entity | 200, or 201 on create | `{ data }` |
| A list | 200 | `{ data, pagination }` |
| A delete | 204 | none |
| An `AppError` (service, validation, your middleware) | its status | `{ error, code, field?, requestId }` |
| Hono's `HTTPException` (e.g. `bearerAuth`) | its status | `{ error, code, field?, requestId }`, plus a prepared JSON body's other fields |
| No route matches (unknown path, wrong method, trailing slash), or a handler's `c.notFound()` | 404 | `{ error: "Not Found", code: "NOT_FOUND", requestId }` |
| Anything unexpected | 500 | `{ error: "Internal server error", code: "INTERNAL", requestId }` |

Clients branch on `code`, never on `error`. An `HTTPException` takes its `code` from its prepared JSON body, else from its status (400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 429 `RATE_LIMITED`, other 4xx `BAD_REQUEST`, 5xx `INTERNAL`). With no prepared JSON `error`, no message and no prepared text, its `error` is the status text: 400 `Bad Request`, 401 `Unauthorized`, 403 `Forbidden`, 404 `Not Found`, 409 `Conflict`, 429 `Too Many Requests`, other 4xx `Request failed`, 5xx `Internal server error`. A `field` is in the body whenever it is a string, the empty string included, and absent otherwise: an `AppError`'s, or an `HTTPException`'s prepared JSON `field`.

`onErrorHandler` (`src/hono/middleware/error-handler.ts`) renders every failure. It logs the unexpected ones with the same `requestId`, so a client's report can be matched to the log line, and their message never reaches the client. `parseRequest` and `parseJsonBody` (`src/hono/validation.ts`) throw a `VALIDATION` error carrying the first failing field's message and its name, which is what lets the form show it under that field. A body that is not JSON is a 400 as well. Read bodies only through `parseJsonBody`, which `src/hono/request-bodies.test.ts` enforces. The health endpoints keep their own probe-oriented shapes.

### Mounting a New Endpoint

```ts
// src/hono/api.ts
import { requestId } from "hono/request-id";
import { AppError } from "@/core/errors";
import clientsEndpoint from "@/hono/api/clients";
import healthEndpoint from "@/hono/api/health";
import { createHono } from "./factory";
import { catchNonError, onErrorHandler } from "./middleware/error-handler";

export const apiHono = createHono(
  requestId({ generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID() }),
  catchNonError,
).basePath("/api");

apiHono.onError(onErrorHandler);
apiHono.notFound((c) => onErrorHandler(new AppError("Not Found", "NOT_FOUND", 404), c));

apiHono.route("/health", healthEndpoint);
apiHono.route("/clients", clientsEndpoint);
```

`catchNonError` hands `onErrorHandler` a thrown value that is not an `Error`, which Hono would otherwise let escape unlogged. A middleware that only adds headers (CORS, secure headers) goes before it, anything else after.

The `createHono()` factory types `Bindings: Env` so `c.env` is fully typed against your Cloudflare configuration.

### Hono vs TanStack Server Functions

| Use Hono REST APIs | Use TanStack Server Functions |
|--------------------|-------------------------------|
| Public APIs for external clients | Server logic called from React |
| Webhooks | Form submissions |
| Third-party integrations | Data fetching for UI |
| Anything with a URL contract | Type-safe client↔server calls |

## Security posture

**The demo API is public, unauthenticated create-read-update-delete. It must not ship as-is.**

Every `/api/*` route answers any request that reaches the Worker — including `POST`, `PUT` and `DELETE` on `/api/clients`. Anyone who knows the URL can write to and delete from your database. The `/clients` page is just as public: its server function `listClients` reads the database without passing through `/api`. That is deliberate: these routes are scaffolding you delete, and a token check shipped in a template invites being mistaken for something production-grade. So no authentication is implemented here. What ships instead is the seam it attaches to.

**Authentication attaches in `src/hono/factory.ts`.** `createHono()` applies every middleware it is handed to `*`, ahead of any handler the endpoint registers:

```ts
import { AppError } from "@/core/errors";
import { type ApiMiddleware, createHono } from "@/hono/factory";

const requireApiKey: ApiMiddleware = async (c, next) => {
  if (c.req.header("authorization") !== `Bearer ${c.env.API_TOKEN}`) {
    throw new AppError("Unauthorized", "UNAUTHORIZED", 401);
  }
  await next();
};

const clientsEndpoint = createHono(requireApiKey);
```

Attach it per endpoint, or on the `createHono()` call in `src/hono/api.ts` to cover every mounted route at once. Existing call sites are untouched — `createHono()` with no arguments is exactly what it was, an unauthenticated endpoint.

**Server functions need their own check.** They never reach Hono, so nothing attached above protects them. Write a `createMiddleware({ type: "function" })` that throws the same `AppError`, and attach it to one function with `.middleware([...])`, or to all of them in `functionMiddleware` in `src/start.tsx`, after `serverFnErrors`.

**Other sites cannot call a server function.** `createCsrfMiddleware` in `src/start.tsx` answers 403 to a call that does not come from the app's own pages, or does not say where it comes from, as `curl` does not. That stops another site from using a visitor's login, and nothing more: a script can still send the right headers, so it is no substitute for authentication. `/api/*` has no such check. A bearer token needs none; if you log API users in with a cookie, add Hono's own `csrf()` middleware.

Hono's own middleware works here too: `createHono(bearerAuth({ token: … }))` throws an `HTTPException`, which `onErrorHandler` renders as `{ error: "Unauthorized", code: "UNAUTHORIZED", requestId }` with the 401's `WWW-Authenticate` header intact. Put middleware you write in `src/hono/middleware/`, and make it throw rather than `return c.json(...)` — a returned body skips `onErrorHandler` and loses its `requestId`, so the `no-middleware-json-response` Biome plugin fails lint on it, whatever the context is named, on `c.text`, `c.body`, `c.html` and `c.newResponse`, and on a `new Response(…)` or `Response.json(…)` the middleware returns itself.

**Before you deploy:**

- Delete [the clients demo](#the-clients-demo), or put authentication in front of both its API and its server function.
- Decide what `/api/health/ready` may disclose. It currently returns the environment name and database reachability to anyone who asks.
- Add cross-origin configuration if browsers on other origins will call this API. None is configured, so none is applied.
- Add rate limiting. There is none, and a public write endpoint without it is a bill waiting to happen.
- Set the Worker's secrets — see [Secrets & Environments](#secrets--environments).

Token validation, session handling, cross-origin configuration and rate limiting are deliberately absent rather than half-implemented: a seam you fill is honest, a partial implementation you inherit is not.

## Error Handling

Error infrastructure lives in `src/core/errors.ts`:

```ts
export class AppError extends Error {
  requestId?: string; // set by serverFnErrors on every AppError leaving a server function
  constructor(
    message: string,
    public code: ErrorCode,
    public status: number = 500,
    public field?: string,
  ) { super(message); this.name = "AppError"; }
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export function unwrap<T>(result: Result<T>): T { /* data, or throws result.error */ }

export function isUniqueViolation(error: unknown): boolean { /* ... */ }
```

- Use `AppError` for known, recoverable failures, with a status from 400 to 599. Any other status is a wiring mistake, logged and answered as the generic 500.
- Services in `src/hono/services/` return `Result<T>` for the failures their caller should expect; handlers `unwrap` it, so `onErrorHandler` stays the API's one error renderer.
- Middleware throws `AppError` or Hono's `HTTPException`; it never returns error JSON.
- Use `InvariantError` for states that mean the code is wrong — it becomes a logged generic 500, and its message never reaches the client.
- On the client, turn a failed response into an `ApiError` with `toApiError(res, fallback)`; it keeps the API's status, code, field and `requestId`. The clients form shows that id as "Reference" under a whole-form error, so a user can quote it.
- Never throw a bare `Error`: the `no-raw-throw` Biome plugin fails lint on `throw new Error(…)` or `throw Error(…)`, with any arguments, and on a built-in subclass such as `TypeError`, also reached through `globalThis`, anywhere in `src/` outside tests. The `no-error-subclass` plugin fails it on a class extending `Error` outside `src/core/errors.ts`, and `noConsole` on a `console` call in app source. The `no-then-chains` plugin rejects `.then()` chains in favour of `await`.
- Check `error.cause.code` (not `error.message`) when inspecting Drizzle errors — the raw Postgres code lives on `cause`. `isUniqueViolation()` is the idiomatic way to detect `23505` conflicts.
- Unexpected errors propagate to the one error boundary of their side, which logs them once with the request's `requestId` and answers "Internal server error": `onErrorHandler` in the API, `serverFnErrors` in a server function. The `unhandled_error` record keeps a failed query's `cause` (the database's reason and SQLSTATE); a failed readiness check logs one `health_check_failed` line and a failed seed one `seed_failed` line, with the same redacted `error`.
- A server function throws `AppError` for an expected failure, validates its input with `parseRequest`, and has no `try`/`catch` of its own. `serverFnErrors`, registered in `src/start.tsx`, sets the error's `requestId`; `appErrorAdapter` brings it to the browser as an `AppError` with its `code`, `status`, `field` and `requestId`. A thrown `redirect()`, `notFound()` or `Response` passes unchanged.

See `.claude/rules/error-handling.md` for the full convention and [docs/decisions/error-handling.md](docs/decisions/error-handling.md) for why it is shaped this way.

## Server Functions & TanStack Query

Server functions run exclusively on the server with full type safety across the boundary:

```ts
// src/core/middleware/example-middleware.ts
export const exampleMiddlewareWithContext = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    // logs one structured line, then hands the handler its context
    return await next({ context: { data: "Some Data From Middleware" } });
  },
);

// src/core/functions/example-input.ts: a named validator lives apart from the
// server functions, or its export would ship Zod to the browser
const ExampleInputSchema = z.object({ exampleKey: z.string().min(1) });

export function validateExampleInput(input: z.input<typeof ExampleInputSchema>) {
  // bad input throws a 400 VALIDATION AppError naming its field
  return parseRequest(ExampleInputSchema, input);
}

// src/core/functions/example-functions.ts
const baseFunction = createServerFn().middleware([exampleMiddlewareWithContext]);

export const examplefunction = baseFunction.validator(validateExampleInput).handler(async (ctx) => {
  // ctx.data — validated input
  // ctx.context — middleware context
  return "Function executed successfully";
});
```

Call them from components via TanStack Query:

```tsx
import { useMutation } from "@tanstack/react-query";
import { examplefunction } from "@/core/functions/example-functions";

export function MyComponent() {
  const mutation = useMutation({ mutationFn: examplefunction });
  return (
    <button
      type="button"
      onClick={() => mutation.mutate({ data: { exampleKey: "Hello Server!" } })}
      disabled={mutation.isPending}
    >
      {mutation.isPending ? "Loading..." : "Call Server Function"}
    </button>
  );
}
```

SSR hydration is wired up by `setupRouterSsrQueryIntegration` in `src/router.tsx`, which also provides the query client to the app — loaders can prefetch into the query cache and it streams down with the HTML.

## Routing & UI

- **File-based routing** — add files to `src/routes/`, the tree auto-generates to `routeTree.gen.ts` on dev/build. Never edit the generated file.
- **Root layout** — `src/routes/__root.tsx`.
- **Shadcn/UI** — add components with `pnpx shadcn@latest add <component>`. Configured via `components.json` (new-york style, Zinc base, CSS variables).
- **Tailwind v4** — configured through the `@tailwindcss/vite` plugin, no separate config file. Styles entrypoint: `src/styles.css`.

## Testing

```bash
pnpm test           # run once
pnpm test:watch     # watch mode
pnpm test:coverage  # v8 coverage
```

- Tests live next to source as `*.test.ts` / `*.test.tsx`.
- Vitest globals are enabled — no need to import `describe` / `it` / `expect`.
- Route files (`src/routes/**`) are excluded from test discovery.
- Test at module boundaries (exported queries, HTTP requests, user interactions), not internals. See `.claude/rules/deep-modules.md`.

The suite is split across Vitest projects, all driven by that one `pnpm test`:

| Project | Runs | Files |
|---------|------|-------|
| `node` | Node | `src/**/*.test.ts`, `scripts/**/*.test.ts` |
| `workers` | `workerd`, via `@cloudflare/vitest-plugin` | `src/**/*.worker.test.ts` |
| `components` | jsdom | `src/**/*.test.tsx` |

The suffix picks the project, so there is nothing to configure per file: name a
test `*.test.tsx` and it renders under a DOM with Testing Library, `*.worker.test.ts`
and it runs in the Workers runtime, anything else and it runs in Node.

`src/dom-shims.ts` stands in for the browser APIs jsdom omits — `ResizeObserver`,
which Radix primitives use to position themselves, and `matchMedia`, which the
theme provider reads. `src/components/theme/theme.test.tsx` is the worked
example: it opens the theme menu by keyboard and asserts the document actually
darkens.

Name a file `*.worker.test.ts` and it runs inside the real Workers runtime with the bindings from `cloudflare.config.ts`, reachable through `cloudflare:test`:

```ts
import { env, SELF } from "cloudflare:test";

const res = await SELF.fetch("https://example.com/api/health/live"); // real dispatch
expect(env.CLOUDFLARE_ENV).toBe("dev");                             // real binding
```

Secrets are never read from your `.dev.vars` for these — `vitest.config.ts` binds inert stand-ins, so the suite behaves the same on your machine and in CI. TanStack Start's server entry is stubbed in that project (it needs a full Start build to resolve); dispatch is what these tests are for, and the stub makes "this request reached the app, not the API" an exact assertion.

Add a project to `vitest.config.ts` to run tests under another environment — exclude `src/routes/**` and keep `pnpm test` the only entry point, both of which `src/vitest-projects.test.ts` enforces.

## Agent Rules & Design Docs

This template is set up for agent-assisted development:

- `AGENTS.md` — project-wide instructions, the same file for every coding agent. Claude Code reads it from version 2.1.277 on, as long as no `CLAUDE.md` or `CLAUDE.local.md` sits beside or above it.
- `.claude/rules/` — topic rules. `general.md`, `deep-modules.md`, `error-handling.md` and `atomic-imports.md` always apply. `cloudflare-deployment.md` and the rules under `.claude/rules/api/`, `.claude/rules/db/` and `.claude/rules/frontend/` activate when an agent touches the files they cover.
- `docs/` — single source of truth for business requirements and design docs.

Not every agent tool is supported to the same degree, and guessing wrong wastes a session. The support level of each is stated in [Agent support](docs/decisions/agent-support.md).

### Decisions already made for you

The choices this template made on your behalf are written down rather than left to be inferred from the code. Each records what was decided, why, and the conditions under which you should decide differently:

- [Database driver](docs/decisions/database-driver.md) — why the fetch-based Neon driver rather than Hyperdrive.
- [Smart Placement](docs/decisions/smart-placement.md) — why it ships off, when to turn it on, and how to measure whether it helped.
- [Agent support](docs/decisions/agent-support.md) — which agent tooling is first-class, best-effort, or unsupported.
- [Error handling](docs/decisions/error-handling.md) — why services return `Result<T>` and one renderer writes every error body.

## Learn More

- **[TanStack Start](https://tanstack.com/start)** — full-stack React framework
- **[TanStack Router](https://tanstack.com/router)** — type-safe routing
- **[TanStack Query](https://tanstack.com/query)** — server state management
- **[Hono](https://hono.dev/)** — fast web framework for APIs
- **[Drizzle ORM](https://orm.drizzle.team/)** — type-safe SQL
- **[Neon](https://neon.tech/)** — serverless Postgres
- **[Cloudflare Workers](https://workers.cloudflare.com/)** — edge computing platform
- **[Shadcn/UI](https://ui.shadcn.com/)** — component library
- **[Tailwind CSS](https://tailwindcss.com/)** — utility-first CSS
- **[Biome](https://biomejs.dev/)** — fast formatter and linter

## License

Open source under the [MIT License](LICENSE).

# tstack-on-cf

TanStack Start frontend + Hono API backend on Cloudflare Workers.

Every coding agent reads this file; never add a `CLAUDE.md`, because Claude Code then reads that instead.

## Stack

| Layer | Technology |
|-------|-----------|
| Framework | TanStack Start (Router + Query + SSR) |
| API | Hono on Cloudflare Workers |
| Runtime | Cloudflare Workers |
| Styling | Tailwind CSS v4, Shadcn (new-york, Zinc, CSS vars) |
| Language | TypeScript (strict) |
| Linter | Biome |
| Package manager | pnpm |

## Project Structure

- `src/routes/` — file-based routes (auto-generates `routeTree.gen.ts`)
- `src/components/` — reusable React components
- `src/components/ui/` — Shadcn primitives (do not edit manually)
- `src/core/functions/` — TanStack server functions
- `src/core/middleware/` — server function middleware
- `src/hono/` — Hono API router, factory and validation
- `src/hono/api/` — endpoints: thin handlers that `unwrap` a service's result
- `src/hono/services/` — business logic, returns `Result<T>`
- `src/hono/middleware/` — Hono middleware, incl. `onErrorHandler`, the one error renderer, and `catchNonError`, which hands it a thrown value that is not an `Error`
- `cloudflare.config.ts` — Worker configuration, one Worker per `--mode` (`dev`, `staging`, `production`)
- `src/server.ts` — custom CF Workers entry (routes `/api/*` → Hono, rest → TanStack)
- `src/start.tsx` — `createStart` options: `defaultSsr`, the global function middleware `serverFnErrors` (every server function's error boundary) and the serialization adapter `appErrorAdapter` (an `AppError` reaches the browser whole), both from `src/core/middleware/server-fn-errors.ts`
- `src/integrations/tanstack-query/` — query client setup (`src/router.tsx` provides it and wires SSR hydration)
- Path alias: `@/*` → `src/*`

## Commands

```bash
pnpm dev                  # dev server (port 3000)
pnpm build                # optimised build of the dev Worker
pnpm serve                # preview the last build
pnpm run deploy           # build + cf deploy (bare `pnpm deploy` is pnpm's own command)
pnpm check:secrets        # is every .dev.vars* complete? names only, never values
pnpm test                 # run all tests
pnpm test:watch           # watch mode
pnpm test:coverage        # with coverage
pnpm cf-typegen           # Env + runtime types from cloudflare.config.ts (gitignored; run once per checkout)
pnpm types                # type-check (tsc --noEmit)
pnpm lint                 # biome check
pnpm lint:fix             # biome auto-fix
pnpm knip                 # unused files/deps/exports
pnpm deps                 # check for updates
pnpm deps:update          # apply minor updates
pnpx shadcn@latest add <component>  # add Shadcn component

# Database (per-environment)
pnpm db:generate:dev      # generate migrations (dev)
pnpm db:generate:staging  # generate migrations (staging)
pnpm db:generate:production # generate migrations (production)
pnpm db:migrate:dev       # apply migrations (dev)
pnpm db:migrate:staging   # apply migrations (staging)
pnpm db:migrate:production # apply migrations (production)
pnpm db:pull:dev          # pull schema from DB (dev)
pnpm db:seed:dev          # seed sample data (dev)
pnpm db:seed:staging      # seed sample data (staging)
pnpm db:seed:production   # seed sample data (production)
pnpm db:studio            # Drizzle Studio (dev)
```

## Architecture

Prefer **deep modules** (Ousterhout): small interface hiding large implementation. Test at module boundaries, not internals. See `.claude/rules/deep-modules.md`.

Technology-specific rules live in `.claude/rules/` with scoped `paths:` frontmatter — they activate automatically when touching relevant files.

## Verification

Max 500 lines per source file — split if exceeding.

<important if="you have finished implementing or modifying code">
Run manually before declaring done:
1. `pnpm types` — type-check
2. `pnpm test` — run all tests
3. `pnpm lint` — lint check
</important>

<important if="you are writing or modifying tests">
- Tests live next to source as `*.test.ts` / `*.test.tsx`
- Vitest with globals enabled — no need to import `describe`/`it`/`expect`
- Path alias `@` resolves to `src/`
- Route files (`src/routes/**`) are excluded from test discovery
- The filename picks the runtime, all from `pnpm test`: `*.worker.test.ts` runs inside the real Workers runtime with `cloudflare.config.ts` bindings via `cloudflare:test`, `*.test.tsx` renders under jsdom with Testing Library, everything else runs in Node
- Browser APIs jsdom lacks are stubbed in `src/dom-shims.ts` — add to it rather than mocking per test
</important>

<important if="you are creating or reviewing design documents">
- `docs/` is the single source of truth for business requirements
- Standing decisions live in `docs/decisions/` — read before re-litigating one
- Apply review notes/status updates directly in the corresponding design doc
- Never create separate md files for reviews/audits/analyses unless explicitly asked
</important>

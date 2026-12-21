---
paths:
  - "src/server.ts"
  - "src/hono/**/*.ts"
---

# Cloudflare Workers Rules

## Worker Entry

- ES module syntax with default export
- Initialize resources (DB) in fetch handler
- Route `/api/*` → Hono, rest → TanStack Start — `isApiRequest()` in `src/server.ts` decides, and matches `/api` and `/api/…` only (not `/apiary`)

## Env Bindings

- Declare bindings in `cloudflare.config.ts`, then run `pnpm cf-typegen`
- Generates the global `Env` and the runtime types in `.cloudflare/types/index.d.ts` (gitignored)
- Access via `c.env` (Hono) — never `process.env`

## Secrets Management

- Never hardcode secrets
- Use `.dev.vars` for local dev (gitignored); staging and production have their own file, see `cloudflare-deployment.md`
- Remote secrets are set per deployed Worker — follow `docs/release-runbook.md`
- Access same as env vars: `env.SECRET_NAME`

## Request Handling

- Workers are stateless — no global mutable state
- Use `waitUntil()` for async work after response
- Respect CPU time limits (Free: 10 ms; Paid: 30 s default, up to 5 min via `limits.cpu_ms`)

```ts
ctx.waitUntil(logAnalytics(request)) // non-blocking
return response
```

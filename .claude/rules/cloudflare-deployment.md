---
paths:
  - "cloudflare.config.ts"
  - "package.json"
  - "vite.config.ts"
  - ".dev.vars*"
  - "scripts/secret-files.ts"
  - "scripts/vite-guards.ts"
  - ".github/workflows/**"
  - "docs/release-runbook.md"
---

# Cloudflare Deployment Rules

## Custom Domains vs Routes

- Prefer `domains` over `triggers.fetch()` with a `zone` — custom domains auto-create DNS records and SSL certs; routes require manual DNS setup
- Routes need a pre-existing proxied DNS record or requests fail with `ERR_NAME_NOT_RESOLVED`

```ts
// Good: auto-creates DNS + SSL
domains: ["app.example.com"],

// Fragile: requires manual DNS record
triggers: [triggers.fetch({ pattern: "app.example.com/*", zone: "example.com" })],
```

## HTTP→HTTPS Enforcement

- NEVER use Cloudflare "Redirect from HTTP to HTTPS" redirect rule template — it intercepts requests before Workers and causes 301 self-redirect loops on Worker custom domains
- USE "Always Use HTTPS" toggle in SSL/TLS → Edge Certificates instead — operates at TLS layer, doesn't conflict with Workers

## SSL/TLS Mode

- Zone SSL/TLS encryption mode MUST be **Full** or **Full (strict)**, never Flexible
- Flexible + any HTTPS redirect = infinite redirect loop

## Environments Are Modes

- `cloudflare.config.ts` is the only Worker configuration; the project has no Wrangler. The Vite plugin fails a build that finds a `wrangler.jsonc` without it, and ignores one beside it
- **`--mode` selects the Worker**: `dev`, `staging` or `production`. The config returns one complete Worker per mode; nothing merges, so shared settings are spread from `shared` and `secrets`
- **Never loosen `requireMode`** (`scripts/vite-guards.ts`) **or add a fallback Worker.** `production` is also Vite's mode for a build that names none; the guard refuses it unless `--mode production` is on the command line, so a forgotten mode fails instead of releasing production
- `vite build --mode <mode>` writes the Worker and its mode to `.cloudflare/output/v1/`; `cf deploy --prebuilt --mode <mode>` ships that and refuses a build made in another mode
- Build with `vite build`, not `cf build`: `cf` 1.2.0 rejects `--mode` for TanStack Start ("does not currently support `--mode`")
- Keep the `undefined` case: `cf` API commands evaluate the config without a mode, and a throw there stops them

## Secrets

- Declare every secret in `secrets` in the config, and add its name to the three `.dev.vars*.example` files and `SECRET_NAMES`; tests check all of them. Never put one in `bindings.text()`: that is committed, and readable in the dashboard
- One file per environment: `.dev.vars`, `.dev.vars.staging`, `.dev.vars.production`. They are never merged, so each lists every secret. The `db:*` scripts read the same files; never add a second one for them
- The examples hold no value: a placeholder would pass the check and be deployed
- Never read a real `.dev.vars*` file. `pnpm check:secrets` names what is missing, empty or undeclared; ask the user to run it
- `cf deploy` stops when a declared secret was never set on the Worker, but uploads an empty one from `--secrets-file` as an empty string. So an environment's first deploy goes through `first-deploy:<env>`, which runs the check first; never call `cf deploy --secrets-file` by hand
- Set a new secret on every deployed Worker before deploying the code that declares it: `cf workers secrets update <NAME> --worker <worker> --type secret_text`, the value typed at the prompt, never as `--text`

## Deploy Script Pattern

```jsonc
"build:staging": "vite build --mode staging",
"deploy:staging": "pnpm run build:staging && cf deploy --prebuilt --mode staging",
"first-deploy:staging": "pnpm run check:secrets staging && pnpm run build:staging && cf deploy --prebuilt --mode staging --secrets-file .dev.vars.staging"
```

Check a release without credentials or an upload by adding `--dry-run` to the `cf deploy`.

## Debugging "Too Many Redirects"

1. `curl -sI https://domain/path` — check if response is 301 to same URL
2. If `server: cloudflare` with no app headers → request never reached Worker
3. Check: Redirect Rules > Page Rules > SSL mode > Worker binding
4. Disable redirect rules first — most common culprit with Workers

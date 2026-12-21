---
paths:
  - "cloudflare.config.ts"
  - "package.json"
  - "vite.config.ts"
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
- **`--mode` selects the Worker**: `dev`, `staging` or `prod`. The config returns one complete Worker per mode; nothing merges, so shared settings are spread from `shared` and `secrets`
- **Never add a `production` case or a fallback Worker.** `production` is Vite's default for a build with no `--mode`; the config throws on it, so a forgotten mode fails instead of releasing production
- `vite build --mode <mode>` writes the Worker and its mode to `.cloudflare/output/v1/`; `cf deploy --prebuilt --mode <mode>` ships that and refuses a build made in another mode
- Build with `vite build`, not `cf build`: `cf` 1.2.0 rejects `--mode` for TanStack Start ("does not currently support `--mode`")
- Keep the `undefined` case: `cf` API commands evaluate the config without a mode, and a throw there stops them

## Deploy Script Pattern

```jsonc
"build:staging": "vite build --mode staging",
"deploy:staging": "pnpm run build:staging && cf deploy --prebuilt --mode staging"
```

Check a release without credentials or an upload by adding `--dry-run` to the `cf deploy`.

## Debugging "Too Many Redirects"

1. `curl -sI https://domain/path` — check if response is 301 to same URL
2. If `server: cloudflare` with no app headers → request never reached Worker
3. Check: Redirect Rules > Page Rules > SSL mode > Worker binding
4. Disable redirect rules first — most common culprit with Workers

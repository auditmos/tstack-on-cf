# Release & rollback runbook

**Status:** accepted · **Applies to:** `package.json` deploy scripts, `cloudflare.config.ts`

Releasing this Worker is a manual procedure. This document is the procedure —
follow it top to bottom for the environment you are releasing, and do not
reconstruct it from memory at the moment you need it most.

The builds and `cf deploy --dry-run` were run against cf 1.2.0 in this
repository. Commands that change a live Worker were only checked with
`--dry-run`, which prints the API request instead of sending it — add it to any
of them to see what you are about to do. `cf` is in beta, so repeat that check
after a major bump. Where a command behaves differently from what its name
suggests, that is written down rather than left to be discovered.

Sign in once with `pnpm exec cf auth login`; `cf` does not reuse a Wrangler
login. In automation, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Why deployment is manual

A continuous deployment pipeline was considered and deliberately rejected for
this template.

A pipeline encodes an account identifier, a set of secret names, a branch
convention, and a mapping from branch to environment. A cloner shares none of
those. Worse, nothing in this repository can exercise a deploy — there is no
account attached to it — so a pipeline would ship untested, and be inherited as
though it worked. The failure would surface on someone else's first release.

The gap that leaves is real. It is a documentation gap, and this document closes
it. What compensates for the missing automation is:

- **CI on every pull request and every push to `main`** — `pnpm lint:ci`,
  `pnpm types`, `pnpm test`, `pnpm knip` and `pnpm build`. Nothing below is a
  substitute for a green pipeline; check it before you start.
- **The deploy-time secret check** described under
  [Once per environment: secrets](#once-per-environment-secrets). It is the one
  automated gate that stands between a release and a Worker that deploys
  successfully and then fails every request.

## Why the migration gate is deliberate

Applying migrations is a manual step, and it stays manual.

A migration is the only part of a release that a redeploy cannot undo.
Rolling back restores the previous code and bindings; it does not restore the
previous schema. Automating "generate, apply, deploy" behind one trigger
would put an irreversible schema change on the same footing as a reversible code
change, with no human between them.

So the gate is: apply the migration, confirm it applied, then deploy the code
that depends on it.

**Ordering rule.** Additive migrations — a new table, a new nullable column —
run *before* the deploy that uses them. Destructive migrations — dropping a
column, tightening a constraint — run *after* the deploy that stopped using
them, as a second release. A destructive migration and the code change that
needs it never ship together; that pairing is what makes a rollback impossible.

If you cannot split the change that way, deploy code that tolerates both
schemas, migrate, then remove the tolerance in a third release.

## Once per environment: secrets

`cloudflare.config.ts` is the source of truth for which secrets the Worker
requires:

```ts
const secrets = {
	DATABASE_HOST: bindings.secret(),
	DATABASE_USERNAME: bindings.secret(),
	DATABASE_PASSWORD: bindings.secret(),
};
```

Every mode spreads the same object into its `env`. Tests fail when a mode, the
log's redaction list or one of the three `.dev.vars*.example` files disagrees.

The values live in one gitignored file per environment: `.dev.vars`,
`.dev.vars.staging` and `.dev.vars.production`. The `db:*` scripts connect with
them, from your machine, and an environment's first deploy uploads its file.
`pnpm check:secrets` names every secret that is missing or empty in them, and
every key that is not a declared secret. It never prints a value.

**`cf deploy` refuses to ship when a declared secret was never set on the
Worker, and names the ones that are missing.** That check is the safety net this
runbook leans on hardest: without it, a forgotten secret produces a deploy that
reports success and a Worker that returns 500 on every request that touches the
database. With it, the release stops before it starts.

**A Worker's first deploy has to bring its secrets with it.** There is no Worker
to set them on yet, so the check above stops the ordinary deploy script. Migrate
the environment's database as in [The sequence](#the-sequence), then run the one
for the environment you are creating:

```bash
pnpm run first-deploy:dev
pnpm run first-deploy:staging
pnpm run first-deploy:production
```

It runs `check:secrets` on that environment's file, builds, and deploys with
`--secrets-file`. The check matters here because `cf` only looks for a name: it
uploads an empty secret as an empty string, and any other key as one more secret.
**A file made before the move to `cf` still has `CLOUDFLARE_ENV=dev` in it**, which
would make staging report itself as dev; the check stops on it, so delete that
line. A literal `$` in a value is written `\$`: the check cannot tell a `$NAME`
that `cf` will expand from one that belongs to the value.

Running it again later replaces the Worker's secrets with the file's.

Ordinary deploys keep the secrets already set. When you declare a new one, set it
on every deployed Worker before you deploy the code that needs it. To set or
change one, name the Worker; the command asks for the value and leaves the others
alone:

```bash
pnpm exec cf workers secrets update DATABASE_PASSWORD --worker tanstack-start-app-staging --type secret_text
```

Change it in that environment's `.dev.vars` file too, or the next migration
connects with the old value.

## The sequence

Every environment follows the same four steps in the same order; only its first
deploy uses `first-deploy:*` for steps 2 and 3. Nothing here is optional, and
step 4 is not "it deployed without an error".

1. **Migrate** — apply pending schema changes and confirm they landed.
2. **Build** — produce an environment-scoped bundle, which bakes that
   environment's name, vars and routing into the build output.
3. **Deploy** — upload the built bundle.
4. **Verify** — prove the running Worker is the build you just made.

### dev

```bash
pnpm db:generate:dev          # only after changing a table definition
pnpm db:migrate:dev
pnpm run build                # optional: inspect the bundle before shipping
pnpm run deploy               # builds, then deploys
```

Then verify:

```bash
curl -sS https://tanstack-start-app.<your-subdomain>.workers.dev/api/health/ready
```

> **`pnpm run deploy`, not `pnpm deploy`.** `deploy` is one of pnpm's own
> commands — it deploys a workspace package to a directory — and pnpm's command
> wins over the script of the same name. `pnpm deploy` will not release
> anything. The `:staging` and `:production` variants have no such collision,
> but `pnpm run` in front of them costs nothing and reads consistently.

### staging

```bash
pnpm db:generate:staging      # only after changing a table definition
pnpm db:migrate:staging
pnpm run build:staging
pnpm run deploy:staging
```

Then verify:

```bash
curl -sS https://tanstack-start-app-staging.<your-subdomain>.workers.dev/api/health/ready
```

Staging keeps `workersDev` and `previewUrls` enabled precisely so a change can
be looked at here before it is promoted.

### production

```bash
pnpm db:generate:production   # only after changing a table definition
pnpm db:migrate:production
pnpm run build:production
pnpm run deploy:production
```

Then verify against your custom domain.

Production ships with `workersDev: false` and `previewUrls: false`, so **it is
not reachable until you configure a custom domain** in the `production` case of
`cloudflare.config.ts`. A production deploy that appears to have nowhere to
answer has not failed — it is waiting for that decision. Prefer `domains` over a
`triggers.fetch()` route; see `.claude/rules/cloudflare-deployment.md`.

## Verifying a release

`/api/health/ready` is the check that answers all four questions at once:

```bash
curl -sS https://<host>/api/health/ready
```

```json
{
  "status": "ok",
  "env": "staging",
  "service": "tstack-on-cf",
  "time": "2026-08-08T05:00:00.000Z",
  "database": "connected"
}
```

- `env` is the build's own idea of which environment it is. If it disagrees with
  the host you called, you deployed the wrong bundle — the most likely cause is
  a `deploy:*` run without its matching `build:*`.
- `database` proves the secrets reached the Worker and the connection works. A
  `degraded` status with `disconnected` returns HTTP 503 and means the Worker is
  running but its credentials or database are not.
- `time` moving between calls proves you are not reading a cached response.

Then confirm what Cloudflare thinks is live, and watch real traffic:

```bash
pnpm exec cf workers deployments list --worker tanstack-start-app-staging --per-page 1
pnpm exec cf observability tail --worker tanstack-start-app-staging
```

Leave the tail running through the first minutes of production traffic.
Structured error logs from the Hono error handler and the database health check
surface there.

## Rolling back

Rolling back means deploying a previous version again. It is the fastest
recovery available and it needs no build. `cf` has no `rollback` command: list
the versions, then give the one you want all of the traffic.

```bash
pnpm exec cf workers versions list --worker tanstack-start-app-production
pnpm exec cf workers deployments create --worker tanstack-start-app-production --body '{
  "strategy": "percentage",
  "versions": [{ "version_id": "<version-id>", "percentage": 100 }],
  "annotations": { "workers/message": "why you are rolling back" }
}'
```

The message is not decoration: `cf workers deployments list` shows it, and it is
what tells the next person whether this version is broken or merely superseded.

Three limits, all of which matter more at 02:00 than they do now:

- **It does not undo a migration.** Code goes back; schema does not. If the bad
  release included a destructive migration, rollback restores code that expects
  columns the database no longer has. This is why the ordering rule above
  exists.
- **A secret changed since that version blocks it.** Cloudflare refuses the
  deployment until you add `--bypass-deployment-checks`. Check first that the old
  code works with the credentials that are valid now.
- **It rolls back one Worker.** Environments are separate Workers with separate
  version histories, so a rollback in production leaves staging as it was.

## Shipping to a fraction of traffic first

For a change you want real traffic to exercise before it owns all of it, upload
the version without releasing it, then split traffic between it and the version
already live.

```bash
pnpm run build:production
pnpm exec cf workers versions create --prebuilt --mode production  # uploads; releases nothing
pnpm exec cf workers versions list --worker tanstack-start-app-production   # note the new version id
pnpm exec cf workers deployments create --worker tanstack-start-app-production --strategy percentage \
  --versions '[{"version_id":"<new-id>","percentage":10},{"version_id":"<current-id>","percentage":90}]'
```

Watch `/api/health/ready` and the tail, then either complete the rollout or
abandon it, by giving one version everything:

```bash
pnpm exec cf workers deployments create --worker tanstack-start-app-production --strategy percentage \
  --versions '[{"version_id":"<new-or-current-id>","percentage":100}]'
```

Finish the split before the next ordinary release: `cf deploy` replaces an active
split with 100% of the version it uploads, after asking.

Gradual rollout splits traffic per request, not per user. A request that lands
on the new version and a follow-up that lands on the old one are both possible,
so the two versions must be able to coexist against one schema — the same
constraint the migration ordering rule imposes.

## Which Worker each command acts on

This is the one non-obvious thing about releasing here, and getting it wrong
points a command at the wrong Worker.

`vite build --mode <mode>` evaluates `cloudflare.config.ts` for that mode and
writes the result to `.cloudflare/output/v1/` — Worker name, vars and
reachability already applied, together with the mode they came from.
`cf deploy --prebuilt` ships that directory and reads nothing else.

| Environment | `--mode` | Worker |
| ----------- | -------- | ------ |
| dev | `dev` | `tanstack-start-app` |
| staging | `staging` | `tanstack-start-app-staging` |
| production | `production` | `tanstack-start-app-production` |

Two mistakes that used to ship the wrong Worker now stop instead:

- **Deploying another environment's build.** The deploy scripts repeat the mode,
  and `cf` refuses output recorded under a different one.
- **Leaving the mode out.** Vite then runs the build as `production`, and
  `requireMode` in `scripts/vite-guards.ts` refuses that unless
  `--mode production` is on the command line.

Build with the scripts, not `cf build --mode`: `cf` does not pass a mode on to
TanStack Start builds and fails with "does not currently support `--mode`".

Commands that build nothing (`cf workers …`, `cf observability tail`) take no
mode. They act on the Worker you name in `--worker`.

# Release & rollback runbook

**Status:** accepted · **Applies to:** `package.json` deploy scripts, `cloudflare.config.ts`

Releasing this Worker is a manual procedure. This document is the procedure —
follow it top to bottom for the environment you are releasing, and do not
reconstruct it from memory at the moment you need it most.

The commands were run with cf 1.2.0 on 2026-12-21, against the live staging and
production Workers of a project made from this template; only `pnpm deploy:dev`
was not. Add `--dry-run` to one that changes a Worker to see the API request
instead of sending it. `cf` is in beta, so check them that way again after a
major bump. Where a command behaves differently from what its name suggests,
that is written down rather than left to be discovered.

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

- **CI on every pull request, and on every push to `main` before the release,
  unless the pull request's run already passed on [exactly those files](./ci.md)**
  — `pnpm peers check`, `pnpm lint:ci`, `pnpm types`, `pnpm test`, `pnpm knip`,
  `pnpm build` and `pnpm budget`. Nothing below is a substitute for
  a green pipeline; check it before you start.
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
`pnpm dev` and every build name each secret that is missing or empty in the file
they use, and every key that is not a declared secret. They never print a value.

**`cf deploy` refuses to ship when a declared secret was never set on the
Worker, and names the ones that are missing.** That check is the safety net this
runbook leans on hardest: without it, a forgotten secret produces a deploy that
reports success and a Worker that returns 500 on every request that touches the
database. With it, the release stops before it starts.

**A Worker's first deploy has to bring its secrets with it.** There is no Worker
to set them on yet, so the check above stops the ordinary deploy script. Migrate
the environment's database as in [The sequence](#the-sequence), then run the pair
for the environment you are creating:

```bash
pnpm build
pnpm deploy:dev --secrets-file .dev.vars

pnpm build:staging
pnpm deploy:staging --secrets-file .dev.vars.staging

pnpm build:production
pnpm deploy:production --secrets-file .dev.vars.production
```

**Stop if the build names a secret or a key**, and fix the file before you deploy.
`cf` fails when a declared secret is missing from it, but uploads an empty one as an
empty string, and any other key as one more secret. A file made before the move to
`cf` still has `CLOUDFLARE_ENV=dev` in it, which would make staging report itself as
dev: delete that line. A literal `$` in a value is written `\$`, or `cf` expands the
`$NAME`.

Running it again later replaces the Worker's secrets with the file's.

Ordinary deploys keep the secrets already set. When you declare a new one, set it
on every deployed Worker before you deploy the code that needs it. To set or
change one, name the Worker; the command asks for the value and leaves the others
alone:

```bash
pnpm exec cf workers secrets update DATABASE_PASSWORD --worker <project>-staging --type secret_text
```

Change it in that environment's `.dev.vars` file too, or the next migration
connects with the old value.

After a rollback, Cloudflare refuses this command with error 10215, because the
latest version is not the one that is live. Deploy the fixed code first, or give
the latest version all of the traffic again, then change the secret.

## The sequence

Every environment follows the same four steps in the same order; only its first
deploy adds `--secrets-file` to step 3. Nothing here is optional, and
step 4 is not "it deployed without an error".

1. **Migrate** — apply pending schema changes and confirm they landed. The
   template ships migrations for dev only, so generate the environment's own
   before its first release and commit the new folder. Without it,
   `db:migrate` exits 1 and prints no error.
2. **Build** — produce an environment-scoped bundle, which bakes that
   environment's name, vars and routing into the build output.
3. **Deploy** — upload the built bundle.
4. **Verify** — prove the running Worker is the build you just made.

### dev

```bash
pnpm db:generate:dev          # only after changing a table definition
pnpm db:migrate:dev
pnpm build                    # optional: inspect the bundle before shipping
pnpm deploy:dev               # builds, then deploys
```

Then verify:

```bash
curl -sS https://<project>-dev.<your-subdomain>.workers.dev/api/health/ready
```

> **`pnpm deploy:dev`, not `pnpm deploy`.** `deploy` is one of pnpm's own
> commands: it copies a workspace package to a directory and releases nothing.

### staging

```bash
pnpm db:generate:staging      # before the first release, then after changing a table definition
pnpm db:migrate:staging
pnpm build:staging
pnpm deploy:staging
```

Then verify:

```bash
curl -sS https://<project>-staging.<your-subdomain>.workers.dev/api/health/ready
```

Staging keeps `workersDev` and `previewUrls` enabled precisely so a change can
be looked at here before it is promoted.

### production

```bash
pnpm db:generate:production   # before the first release, then after changing a table definition
pnpm db:migrate:production
pnpm build:production
pnpm deploy:production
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
  "service": "<project>",
  "time": "2026-08-08T05:00:00.000Z",
  "database": "connected"
}
```

- `env` is the build's own idea of which environment it is. If it disagrees with
  the host you called, the first deploy uploaded a secrets file with a
  `CLOUDFLARE_ENV` line in it. A build made for another environment is not the
  cause: `cf` refuses to deploy one.
- `database` proves the secrets reached the Worker and the connection works. A
  `degraded` status with `disconnected` returns HTTP 503 and means the Worker is
  running but its credentials or database are not.
- `time` moving between calls proves you are not reading a cached response.

Then open the site in a browser, with its console open:

- **The page hydrates.** Click something that changes state: switch the theme,
  then follow a link and come back. HTML on the screen proves nothing here.
- **The console shows no errors**, on `/` and on every page the release changed.

Nothing else would tell you. Types, tests and a health check cannot see a bundle
that renders on the server but never hydrates: the page looks right and answers
no click. Bundler bugs have shipped exactly that
([rolldown#10228](https://github.com/rolldown/rolldown/issues/10228)), so do not
skip this for a release that only updates dependencies.

Then confirm what Cloudflare thinks is live, and watch real traffic:

```bash
pnpm exec cf workers deployments list --worker <project>-staging --per-page 1
pnpm exec cf observability tail --worker <project>-staging
```

Leave the tail running through the first minutes of production traffic.
Structured error logs from the Hono error handler and the database health check
surface there.

## Rolling back

Rolling back means deploying a previous version again. It is the fastest
recovery available and it needs no build. `cf` has no `rollback` command: list
the versions, then give the one you want all of the traffic.

```bash
pnpm exec cf workers versions list --worker <project>-production
pnpm exec cf workers deployments create --worker <project>-production --body '{
  "strategy": "percentage",
  "versions": [{ "version_id": "<version-id>", "percentage": 100 }],
  "annotations": { "workers/message": "why you are rolling back" }
}'
```

Visitors can get the bad version for up to 30 seconds more, so wait before you
decide that the rollback failed.

The message is not decoration: `cf workers deployments list` shows it, and it is
what tells the next person whether this version is broken or merely superseded.

Three limits, all of which matter more at 02:00 than they do now:

- **It does not undo a migration.** Code goes back; schema does not. If the bad
  release included a destructive migration, rollback restores code that expects
  columns the database no longer has. This is why the ordering rule above
  exists.
- **A secret changed since that version blocks it.** Cloudflare refuses the
  deployment until you add `--bypass-deployment-checks`. Check first that the old
  code works with the credentials that are valid now. The reverse holds too: you
  [cannot change a secret](#once-per-environment-secrets) while an older version
  is live.
- **It rolls back one Worker.** Environments are separate Workers with separate
  version histories, so a rollback in production leaves staging as it was.

## Shipping to a fraction of traffic first

For a change you want real traffic to exercise before it owns all of it, upload
the version without releasing it, then split traffic between it and the version
already live.

```bash
pnpm build:production
pnpm exec cf workers versions create --prebuilt --mode production  # uploads; releases nothing
pnpm exec cf workers versions list --worker <project>-production   # note the new version id
pnpm exec cf workers deployments create --worker <project>-production --strategy percentage \
  --versions '[{"version_id":"<new-id>","percentage":10},{"version_id":"<current-id>","percentage":90}]'
```

Watch `/api/health/ready` and the tail, then either complete the rollout or
abandon it, by giving one version everything:

```bash
pnpm exec cf workers deployments create --worker <project>-production --strategy percentage \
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
| dev | `dev` | `<project>-dev` |
| staging | `staging` | `<project>-staging` |
| production | `production` | `<project>-production` |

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

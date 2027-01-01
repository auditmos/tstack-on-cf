# CI and release checks

**Status:** accepted · **Applies to:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/test-sequencer.ts`, `scripts/tested-tree.ts`

What runs between opening a pull request and the GitHub release, and the two
decisions the workflows make on their own. Nothing here deploys: that is
[manual](./release-runbook.md#why-deployment-is-manual).

| Job | Runs | Waits for |
| --- | ---- | --------- |
| `Static checks` | peers, lint, types, knip, build, bundle budget | nothing |
| `Tests 1/2`, `Tests 2/2` | half of the test files each | nothing |
| `Checks` | fails unless every job above passed, then names the tree they tested | all of them |
| `Plan` (push to `main`) | decides whether the checks run again | nothing |
| `Release` (push to `main`) | semantic-release | `Plan`, and the checks if they ran |

`Checks` is the one status a branch rule should require.

## When a push to main skips the checks

A merge used to run every check a second time on the files the pull request had
just been checked on. Now the `Plan` job of `release.yml` runs `scripts/tested-tree.ts`,
which skips them when **all** of this holds:

1. The pushed commit is the merge commit of exactly one merged pull request, and
   that pull request is not from a fork.
2. Every CI run on that pull request's last commit passed, and there is at least
   one. Only a run that never started, as a bot's without approval, is ignored.
3. One of those runs tested the same git tree as the pushed commit. A tree is the
   hash of every file, so the same tree means the same files.
4. Those runs can be no other pull request's: the base never changed, no run is of
   another branch or older than the pull request, and no other pull request from the
   same branch is open, has the same commit or changed after this one opened. A run
   names its tree by the `ci.yml` of its own merge, so one into a branch with a weaker
   `ci.yml` proves nothing.

Each green CI run says what it tested in the name of the last step of `Checks`:
`Tested tree <hash>`. The hash is of what the run checked out, which for a pull
request is its merge with `main` at that moment. If `main` moved before the merge,
the trees differ and the checks run.

**Anything unclear runs every check:** a direct push, an API error, a run that is
still going, failed or was cancelled, even beside a green one, or a `Plan` job that
failed. `Release` needs green checks or that one clear answer. A direct push waits
about 10 seconds for `Plan` first.

`release.yml`, `scripts/tested-tree.ts` and its test are the same in all five
templates (tstack-on-cf, hono-on-cf, saas-on-cf, astro-on-cf, effect-on-cf), but for
the test runner effect-on-cf imports. Change one, change the others.

To force the checks on `main`, run `gh workflow run ci.yml --ref main`.

## How the tests are split

Vitest's own `--shard` splits by a hash of the path, so the slow files can land
together. `scripts/test-sequencer.ts` gives each file, slowest first, to the shard
with the least work, by the CPU times in its `CPU_SECONDS`. Every file is in
exactly one shard whatever that table says: an unlisted file counts as half a
second, and a stale number only makes the shards uneven.

Measure again when one shard's `Test` step takes about five seconds longer than
the other's. The numbers are CPU seconds (`user` plus `sys`) on the runner, one file
at a time, less the 0.9 s an almost empty file takes:

```bash
time pnpm exec vitest run scripts/seed.test.ts
```

To change the number of shards, change `matrix.shard` and the `/2` beside it;
`src/ci-workflow.test.ts` fails when they disagree.

Vitest starts one worker fewer than the runner has cores: three of four on a
public repository's `ubuntu-latest`. A fourth was measured and did not help,
because Vitest itself and the child processes some tests start need the last core.

## What it costs

GitHub bills a private repository per job, rounded up to a minute; standard
runners are free for a public one. Splitting makes a pull request's checks faster
but bills more jobs, and the skipped checks after the merge win part of it back.
A private project that would rather save minutes can set `shard: [1]` with `/1`.

# CI and release checks

**Status:** accepted · **Applies to:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/test-sequencer.ts`, `scripts/tested-tree.ts`

What runs between opening a pull request and the GitHub release, and the two
decisions the workflows make on their own. Nothing here deploys: that is
[manual](./release-runbook.md#why-deployment-is-manual).

| Job | Runs | Waits for |
| --- | ---- | --------- |
| `Static checks` | peers, lint, types, knip, build, bundle budget | nothing |
| `Tests 1/2`, `Tests 2/2` | half of the test files each | nothing |
| `Checks` | fails unless every job above passed | all of them |
| `Plan` (push to `main`) | decides whether the checks run again | nothing |
| `Release` (push to `main`) | semantic-release | `Plan`, and the checks if they ran |

`Checks` is the one status a branch rule should require.

## When a push to main skips the checks

A merge used to run every check a second time on the files the pull request had
just been checked on. `scripts/tested-tree.ts` skips them when **all** of this holds:

1. The pushed commit is the merge commit of exactly one merged pull request.
2. Every CI run on that pull request's last commit passed. Runs that never
   started or were cancelled do not count for or against it, but at least one
   has to have passed.
3. One of those runs tested the same git tree as the pushed commit. A tree is the
   hash of every file, so the same tree means the same files.

Each green CI run proves the third point with an artifact named
`tested-tree-<hash>`, kept for 30 days. The hash is of what the run checked out,
which for a pull request is its merge with `main` at that moment. If `main` moved
before the merge, the trees differ and the checks run.

**Anything unclear runs every check:** a direct push, an API error, an expired
artifact, a run still going, a commit that passed once and failed once, or a
`Plan` job that failed. `Release` needs green checks or that one clear answer.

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

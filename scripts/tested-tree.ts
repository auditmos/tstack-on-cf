/**
 * Decides whether a push to main needs the CI checks again, for
 * .github/workflows/release.yml. It does not when the merged pull request's own
 * CI run was green on exactly the files that are now on main.
 *
 * A green CI run leaves an artifact named after the git tree it checked out. For
 * a pull request that is the merge with main as it was then, so comparing it with
 * the merged commit's tree also catches a main that moved in between.
 *
 * Anything else answers "run the checks": a direct push, an API error, an expired
 * artifact, a run that is red or still going.
 *
 *   node scripts/tested-tree.ts    writes `tested=true|false` to $GITHUB_OUTPUT
 */

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CI_WORKFLOW = ".github/workflows/ci.yml";

/** The artifact ci.yml uploads once every check passed. */
const artifactName = (tree: string) => `tested-tree-${tree}`;

/** A bot pull request's `pull_request` run waits for a click that never comes. */
const DID_NOT_RUN = ["action_required", "cancelled", "skipped"];

/** More than this many runs or artifacts would be a second page: not looked at, so not trusted. */
const PER_PAGE = 100;

export interface Verdict {
	tested: boolean;
	reason: string;
}

/** GETs a path under `/repos/{owner}/{repo}/`; throws when the answer is not a 2xx. */
export type GetJson = (path: string) => Promise<unknown>;

interface Pull {
	number: number;
	merged_at: string | null;
	merge_commit_sha: string | null;
	head: { sha: string };
}

interface Run {
	id: number;
	path: string;
	event: string;
	head_sha: string;
	conclusion: string | null;
}

const checks = (reason: string): Verdict => ({ tested: false, reason });

async function decide(sha: string, get: GetJson): Promise<Verdict> {
	const pulls = (await get(`commits/${sha}/pulls`)) as Pull[];
	const merged = pulls.filter((pull) => pull.merged_at && pull.merge_commit_sha === sha);
	const [pull] = merged;
	if (!pull || merged.length !== 1) return checks("the commit is not one merged pull request");

	const { workflow_runs, total_count } = (await get(
		`actions/workflows/ci.yml/runs?head_sha=${pull.head.sha}&per_page=${PER_PAGE}`,
	)) as { workflow_runs: Run[]; total_count: number };
	if (total_count > PER_PAGE) return checks(`#${pull.number} has too many CI runs to read`);
	const runs = workflow_runs.filter((run) => !DID_NOT_RUN.includes(run.conclusion ?? ""));
	// Every one of them: a commit that passed once and failed once is not green.
	const green = runs.every(
		(run) =>
			run.conclusion === "success" && run.path === CI_WORKFLOW && run.head_sha === pull.head.sha,
	);
	if (runs.length === 0 || !green) return checks(`CI is not green on #${pull.number}`);

	const { tree } = (await get(`git/commits/${sha}`)) as { tree: { sha: string } };
	if (!/^[0-9a-f]{40,64}$/.test(tree.sha)) return checks("the merged commit has no readable tree");
	for (const run of runs) {
		const { artifacts } = (await get(
			`actions/runs/${run.id}/artifacts?name=${artifactName(tree.sha)}&per_page=${PER_PAGE}`,
		)) as { artifacts: { name: string; expired: boolean }[] };
		if (artifacts.some(({ name, expired }) => name === artifactName(tree.sha) && !expired)) {
			return {
				tested: true,
				reason: `run ${run.id} of #${pull.number} passed on tree ${tree.sha}`,
			};
		}
	}
	return checks(`CI of #${pull.number} did not test tree ${tree.sha}`);
}

/** Never throws: what cannot be read has not been shown to be tested. */
export async function testedTree(sha: string, get: GetJson): Promise<Verdict> {
	try {
		return await decide(sha, get);
	} catch (error) {
		return checks(`could not tell: ${error instanceof Error ? error.message : String(error)}`);
	}
}

async function main(): Promise<void> {
	const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_OUTPUT, GITHUB_TOKEN } =
		process.env;
	const get: GetJson = async (path) => {
		const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${GITHUB_TOKEN}`,
			},
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
		return response.json();
	};
	const { tested, reason } = await testedTree(GITHUB_SHA ?? "", get);
	console.log(`${tested ? "Skipping the checks" : "Running every check"}: ${reason}`);
	if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `tested=${tested}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

import { type GetJson, testedTree } from "./tested-tree";

const MERGED = "a".repeat(40);
const HEAD = "b".repeat(40);
const TREE = "c".repeat(40);
const OTHER_TREE = "d".repeat(40);

const PULL = { number: 7, merged_at: "2027-01-01", merge_commit_sha: MERGED, head: { sha: HEAD } };
const RUN = {
	id: 1,
	path: ".github/workflows/ci.yml",
	event: "pull_request",
	head_sha: HEAD,
	conclusion: "success" as string | null,
};

interface Api {
	pulls?: unknown;
	runs?: (typeof RUN)[];
	runCount?: number;
	tree?: unknown;
	/** Artifacts by run id, before GitHub's `name` filter. */
	artifacts?: Record<number, { name: string; expired: boolean }[]>;
}

/** GitHub's answers for a merged pull request whose CI passed on the merged tree, but for `api`. */
function github(api: Api = {}): GetJson {
	const {
		pulls = [PULL],
		runs = [RUN],
		runCount = runs.length,
		tree = { sha: TREE },
		artifacts = { 1: [{ name: `tested-tree-${TREE}`, expired: false }] },
	} = api;
	return async (path) => {
		if (path === `commits/${MERGED}/pulls`) return pulls;
		if (path === `git/commits/${MERGED}`) return { tree };
		if (path.startsWith(`actions/workflows/ci.yml/runs?head_sha=${HEAD}&`)) {
			return { workflow_runs: runs, total_count: runCount };
		}
		const [, id, name] = /^actions\/runs\/(\d+)\/artifacts\?name=([^&]+)&/.exec(path) ?? [];
		if (!id) throw new Error(`unexpected GET ${path}`);
		return { artifacts: (artifacts[Number(id)] ?? []).filter((a) => a.name === name) };
	};
}

describe("testedTree", () => {
	it("skips the checks when the pull request's CI passed on the merged tree", async () => {
		expect(await testedTree(MERGED, github())).toEqual({
			tested: true,
			reason: `run 1 of #7 passed on tree ${TREE}`,
		});
	});

	// A bot's pull request is tested by a dispatched run; its own waits for a click.
	it.each(["action_required", "cancelled", "skipped"])(
		"looks past a run that did not run (%s) to the one that passed",
		async (conclusion) => {
			const runs = [
				{ ...RUN, id: 2, conclusion },
				{ ...RUN, event: "workflow_dispatch" },
			];
			expect((await testedTree(MERGED, github({ runs }))).tested).toBe(true);
		},
	);

	it("finds the tree on whichever green run tested it", async () => {
		const api = {
			runs: [{ ...RUN, id: 2 }, RUN],
			artifacts: {
				1: [{ name: `tested-tree-${TREE}`, expired: false }],
				2: [{ name: `tested-tree-${OTHER_TREE}`, expired: false }],
			},
		};
		expect((await testedTree(MERGED, github(api))).tested).toBe(true);
	});

	it.each<[string, Api]>([
		["the commit was pushed to main directly", { pulls: [] }],
		["the pull request is not merged", { pulls: [{ ...PULL, merged_at: null }] }],
		["the commit is not the one the merge made", { pulls: [{ ...PULL, merge_commit_sha: HEAD }] }],
		["two pull requests claim the commit", { pulls: [PULL, PULL] }],
		["CI never ran", { runs: [] }],
		["CI is still running", { runs: [{ ...RUN, conclusion: null }] }],
		["CI failed", { runs: [{ ...RUN, conclusion: "failure" }] }],
		["CI timed out", { runs: [{ ...RUN, conclusion: "timed_out" }] }],
		["CI passed once and failed once", { runs: [RUN, { ...RUN, id: 2, conclusion: "failure" }] }],
		["every CI run was cancelled", { runs: [{ ...RUN, conclusion: "cancelled" }] }],
		["the run is of another workflow", { runs: [{ ...RUN, path: ".github/workflows/x.yml" }] }],
		["the run is of another commit", { runs: [{ ...RUN, head_sha: MERGED }] }],
		["there are more runs than one page", { runCount: 101 }],
		["main moved, so CI tested another tree", { tree: { sha: OTHER_TREE } }],
		["the run left no artifact", { artifacts: {} }],
		[
			"the artifact expired",
			{ artifacts: { 1: [{ name: `tested-tree-${TREE}`, expired: true }] } },
		],
		["the commit has no tree", { tree: { sha: "" } }],
		["an answer has another shape", { pulls: { message: "Not Found" } }],
	])("runs every check when %s", async (_case, api) => {
		const verdict = await testedTree(MERGED, github(api));
		expect(verdict.tested).toBe(false);
		expect(verdict.reason).not.toBe("");
	});

	it.each(["commits/", "actions/workflows/", "git/commits/", "actions/runs/"])(
		"runs every check when GET %s fails",
		async (prefix) => {
			const get = github();
			const failing: GetJson = async (path) => {
				if (path.startsWith(prefix)) throw new Error("GET answered 503");
				return get(path);
			};
			expect(await testedTree(MERGED, failing)).toEqual({
				tested: false,
				reason: "could not tell: GET answered 503",
			});
		},
	);
});

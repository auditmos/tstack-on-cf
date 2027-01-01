import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const WORKFLOWS = resolve(ROOT, ".github", "workflows");
const CI_WORKFLOW = resolve(WORKFLOWS, "ci.yml");

const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
	engines: { node: string };
	scripts: Record<string, string>;
};

/** The workflow's single-line `run:` commands, in the order the job runs them. */
function runCommands(file: string): string[] {
	return readFileSync(file, "utf8")
		.split("\n")
		.map((line) => line.match(/^\s*run:\s+(.+?)\s*$/)?.[1])
		.filter((command): command is string => command !== undefined);
}

/** Every workflow file whose text matches. */
function workflowsWith(pattern: RegExp): string[] {
	return readdirSync(WORKFLOWS).filter((file) =>
		pattern.test(readFileSync(resolve(WORKFLOWS, file), "utf8")),
	);
}

describe("CI workflow", () => {
	it("exists", () => {
		expect(existsSync(CI_WORKFLOW)).toBe(true);
	});

	// A push to main is a release, and release.yml calls this file for it: a
	// `push` trigger here would run every check twice.
	it("triggers on pull requests and when the release calls it, not on a push", () => {
		const body = readFileSync(CI_WORKFLOW, "utf8");
		expect(body).toMatch(/^ {2}pull_request:/m);
		expect(body).toMatch(/^ {2}workflow_call:/m);
		expect(body).not.toMatch(/^ {2}push:/m);
	});

	// `Checks` is the status check a branch rule requires, the same name in all
	// five templates. It stands for every other job, so it has to wait for each
	// of them, and to run when one fails: GitHub counts a skipped check as passed.
	it("ends in one job, named Checks, that needs every other job to have passed", () => {
		const jobs = readFileSync(CI_WORKFLOW, "utf8").split(/^jobs:\n/m)[1] ?? "";
		const ids = [...jobs.matchAll(/^ {2}([\w-]+):$/gm)].map((match) => match[1] ?? "");
		const others = ids.filter((id) => id !== "checks");
		const gate = jobs.slice(jobs.search(/^ {2}checks:$/m));

		expect(others.length).toBeGreaterThan(0);
		expect(gate).toMatch(/^ {2}checks:\n {4}name: Checks\n/);
		expect(gate).toContain(`\n    needs: [${others.join(", ")}]\n    if: always()\n`);
		expect(gate).toContain(
			`RESULTS: ${others.map((id) => `\${{ needs.${id}.result }}`).join(" ")}\n`,
		);
		expect(runCommands(CI_WORKFLOW)).toContain(
			`test "$RESULTS" = "${others.map(() => "success").join(" ")}"`,
		);
		expect(jobs).not.toMatch(/continue-on-error/);
	});

	it("runs every shard of the tests, and lets each one finish", () => {
		const body = readFileSync(CI_WORKFLOW, "utf8");
		const shards = (body.match(/^ {8}shard: \[(.+)\]$/m)?.[1] ?? "").split(", ").map(Number);

		expect(shards).toEqual(shards.map((_shard, index) => index + 1));
		expect(runCommands(CI_WORKFLOW)).toContain(
			`pnpm run test --shard=\${{ matrix.shard }}/${shards.length}`,
		);
		expect(body).toMatch(/^ {6}fail-fast: false$/m);
	});

	// scripts/tested-tree.ts trusts the tree a run names, so only the gate may name it.
	it("names the tree it tested in the gate, after every check passed", () => {
		const body = readFileSync(CI_WORKFLOW, "utf8");
		const gate = body.slice(body.search(/^ {2}checks:$/m));
		const passed = gate.indexOf('run: test "$RESULTS"');
		const checkout = gate.indexOf("uses: actions/checkout@");
		const read = gate.indexOf("git rev-parse 'HEAD^{tree}'");

		expect(passed).toBeGreaterThan(0);
		expect(checkout).toBeGreaterThan(passed);
		expect(read).toBeGreaterThan(checkout);
		expect(gate.indexOf("- name: Tested tree ")).toBeGreaterThan(read);
	});

	// The gate is only as good as what it runs. Each of these is a distinct
	// failure class a change can introduce.
	it.each(["lint:ci", "types", "knip", "build"])("runs pnpm %s", (script) => {
		const runSteps = readFileSync(CI_WORKFLOW, "utf8")
			.split("\n")
			.filter((line) => /^\s*run:\s/.test(line));
		expect(runSteps).toContainEqual(expect.stringMatching(`pnpm run ${script}\\s*$`));
	});

	it("is dispatchable, so a run can be requested for a branch", () => {
		expect(readFileSync(CI_WORKFLOW, "utf8")).toMatch(/^\s*workflow_dispatch:/m);
	});

	it("checks the bundle budget after building", () => {
		const commands = runCommands(CI_WORKFLOW);
		expect(commands.indexOf("pnpm run budget")).toBeGreaterThan(commands.indexOf("pnpm run build"));
	});

	// pnpm only warns about an unmet peer, and it skips the peer check entirely
	// when it installs from an existing lockfile, so #40 installed cleanly and
	// only broke at build. Checking right after install names the peer instead.
	it("checks peer dependencies after install and before the build", () => {
		const commands = runCommands(CI_WORKFLOW);
		const install = commands.indexOf("pnpm install --frozen-lockfile");
		const peers = commands.indexOf("pnpm peers check");
		expect(install).toBeGreaterThanOrEqual(0);
		expect(peers).toBeGreaterThan(install);
		expect(peers).toBeLessThan(commands.indexOf("pnpm run build"));
	});
});

// A moving alias (`lts/*`) changes the runtime under a green build, and a second
// literal drifts from the version developers run.
describe("every workflow that sets up Node", () => {
	const settingUpNode = workflowsWith(/uses:\s*actions\/setup-node@/);

	it("includes the CI and release jobs", () => {
		expect(settingUpNode).toEqual(expect.arrayContaining(["ci.yml", "release.yml"]));
	});

	it.each(settingUpNode)("%s takes the version from .node-version", (file) => {
		const body = readFileSync(resolve(WORKFLOWS, file), "utf8");
		const setups = body.match(/uses:\s*actions\/setup-node@/g) ?? [];
		expect(body.match(/^\s*node-version-file:\s*\.node-version\s*$/gm)).toHaveLength(setups.length);
		expect(body).not.toMatch(/^\s*node-version:/m);
	});

	it("gets an exact version that engines.node accepts", () => {
		const pinned = readFileSync(resolve(ROOT, ".node-version"), "utf8").trim();
		const minimum = pkg.engines.node.match(/^>=(\d+\.\d+\.\d+)$/)?.[1];
		expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
		expect(minimum).toBeDefined();
		expect(pinned.localeCompare(minimum ?? "", "en", { numeric: true })).toBeGreaterThanOrEqual(0);
	});
});

describe("every workflow that installs dependencies", () => {
	const installing = workflowsWith(/run:\s*pnpm install\b/);

	it("includes the CI and release jobs", () => {
		expect(installing).toEqual(expect.arrayContaining(["ci.yml", "release.yml"]));
	});

	// `prepare` installs the git hooks in the runner too. They are a local safety
	// net and must not fire on an automated push (a bot branch, a release commit).
	it.each(installing)("%s turns the git hooks off for the whole run", (file) => {
		const body = readFileSync(resolve(WORKFLOWS, file), "utf8");
		const topLevelEnv = body.match(/^env:\n((?:[ \t].*\n|\n)*)/m)?.[1];
		expect(topLevelEnv).toMatch(/^ {2}SKIP_SIMPLE_GIT_HOOKS: "1"$/m);
	});

	it.each(installing)("%s lets the install scripts run", (file) => {
		expect(readFileSync(resolve(WORKFLOWS, file), "utf8")).not.toMatch(/--ignore-scripts/);
	});
});

// The types are gitignored, so without an install that generates them a checkout
// has no `Env` at all and its type check fails. The release job did, on the first
// push after the types left the repository, while CI passed.
describe("every workflow that type-checks", () => {
	const typeChecking = workflowsWith(/run:\s*pnpm run types\s*$/m);

	it("includes the CI job", () => {
		expect(typeChecking).toContain("ci.yml");
	});

	it("gets the worker types from an install", () => {
		expect(pkg.scripts.prepare).toMatch(/\bcf workers types\b/);
	});

	it.each(typeChecking)("%s installs before that", (file) => {
		const commands = runCommands(resolve(WORKFLOWS, file));
		const install = commands.indexOf("pnpm install --frozen-lockfile");
		expect(install).toBeGreaterThanOrEqual(0);
		expect(install).toBeLessThan(commands.indexOf("pnpm run types"));
	});
});

describe("release workflow", () => {
	const RELEASE_WORKFLOW = resolve(WORKFLOWS, "release.yml");
	const body = readFileSync(RELEASE_WORKFLOW, "utf8");

	// One list of checks for a merge and a release. The list this file used to
	// repeat drifted: it released without the peer check and the bundle budget.
	it("runs the CI workflow before it releases, and no check of its own", () => {
		expect(body).toMatch(
			/^ {2}ci:\n {4}name: CI\n {4}needs: plan\n {4}if: .+\n {4}uses: \.\/\.github\/workflows\/ci\.yml$/m,
		);
		expect(body).toMatch(/^ {2}release:\n {4}name: Release\n {4}needs: \[plan, ci\]$/m);
		expect(runCommands(RELEASE_WORKFLOW)).toEqual([
			"node scripts/tested-tree.ts",
			"pnpm install --frozen-lockfile",
			"npx semantic-release",
		]);
	});

	/** Whether `job`'s own `if:` lets it run. The expressions read the same in JavaScript. */
	function runs(
		job: "ci" | "release",
		plan: { result: string; tested?: string },
		ci = "",
		cancelled = false,
	): boolean {
		const condition = body.match(
			new RegExp(`^  ${job}:\\n(?:    .*\\n)*?    if: \\$\\{\\{ (.+) \\}\\}$`, "m"),
		)?.[1];
		const needs = {
			plan: { result: plan.result, outputs: { tested: plan.tested ?? "" } },
			ci: { result: ci },
		};
		return new Function("needs", "cancelled", `return ${condition};`)(needs, () => cancelled);
	}

	const TESTED = { result: "success", tested: "true" };

	it("skips the checks, and still releases, only when the plan says the tree is tested", () => {
		expect(runs("ci", TESTED)).toBe(false);
		expect(runs("release", TESTED, "skipped")).toBe(true);
	});

	it.each([
		["says it is not tested", { result: "success", tested: "false" }],
		["says nothing", { result: "success" }],
		["failed", { result: "failure" }],
		["failed after it said tested", { result: "failure", tested: "true" }],
		["was skipped", { result: "skipped" }],
	])("runs every check when the plan %s, and releases only if they pass", (_case, plan) => {
		expect(runs("ci", plan)).toBe(true);
		expect(runs("release", plan, "success")).toBe(true);
		for (const ci of ["failure", "cancelled", "skipped"]) {
			expect(runs("release", plan, ci)).toBe(false);
		}
	});

	it("releases nothing once the run is cancelled, or when checks that ran did not pass", () => {
		expect(runs("release", TESTED, "skipped", true)).toBe(false);
		expect(runs("release", TESTED, "failure")).toBe(false);
	});

	// The plan runs the repository's code too, and only has to read.
	it("gives the plan a read-only token", () => {
		const plan = body.slice(body.search(/^ {2}plan:$/m), body.search(/^ {2}ci:$/m));
		expect(plan).toMatch(
			/^ {4}permissions:\n {6}actions: read\n {6}contents: read\n {6}pull-requests: read\n {4}outputs:$/m,
		);
		expect(plan).toContain("persist-credentials: false");
	});

	// The release job's token can push, and the checks run the repository's code.
	it("gives the checks a read-only token", () => {
		expect(body).toMatch(
			/uses: \.\/\.github\/workflows\/ci\.yml\n {4}permissions:\n {6}contents: read$/m,
		);
	});
});

// peter-evans/create-pull-request pushes with GITHUB_TOKEN. GitHub creates the
// `pull_request` run for such a PR but parks it in `action_required` pending a
// human approval. workflow_dispatch is an explicit exception to that gate, so
// each bot workflow asks CI to run on its own branch and the checks execute
// without anyone clicking approve.
describe("bot pull requests get the same checks", () => {
	const BOT_WORKFLOWS = [
		["deps-update.yml", "chore/deps-update"],
		["compat-date.yml", "chore/compat-date-bump"],
	] as const;

	it.each(BOT_WORKFLOWS)("%s dispatches CI on %s", (file, branch) => {
		const body = readFileSync(resolve(WORKFLOWS, file), "utf8");
		expect(body).toMatch(new RegExp(`gh workflow run ci\\.yml --ref ${branch}`));
	});

	it.each(BOT_WORKFLOWS)("%s can write to the actions API", (file) => {
		const body = readFileSync(resolve(WORKFLOWS, file), "utf8");
		expect(body).toMatch(/^\s*actions:\s*write/m);
	});
});

// The weekly job checks nothing itself. A check that failed there ended the job
// before the pull request existed, so nine Mondays' bumps reached nobody. The
// pull request always opens, and CI (peers, types, build: what #40 needed) runs
// on it, where a failure is a red check on a diff.
describe("weekly deps job", () => {
	const DEPS_WORKFLOW = resolve(WORKFLOWS, "deps-update.yml");
	const body = readFileSync(DEPS_WORKFLOW, "utf8");
	const commands = runCommands(DEPS_WORKFLOW);
	const REFRESH = "pnpm install --no-frozen-lockfile";
	const OPEN_PR = body.indexOf("uses: peter-evans/create-pull-request@");

	it("bumps, resolves the lockfile, then syncs what follows the bumped packages", () => {
		expect(commands.slice(0, 4)).toEqual([
			"pnpm install --frozen-lockfile",
			"pnpm run deps:update",
			REFRESH,
			"pnpm run --if-present deps:sync",
		]);
	});

	// The bump installs releases nobody has reviewed, and their install scripts run.
	it("gives the job that installs packages no token that can write", () => {
		const [bump = "", openPr = ""] = body.split(/^ {2}open-pr:$/m);
		expect(bump).toMatch(/^permissions:\n {2}contents: read$/m);
		expect(bump).toContain("persist-credentials: false");
		expect(bump).not.toMatch(/^\s*[\w-]+:\s*write/m);
		expect(bump).not.toContain("secrets.");
		expect(openPr).toMatch(/^ {6}contents: write$/m);
		expect(openPr).not.toMatch(/uses: (pnpm\/|actions\/setup-node)|run: (pnpm|npm|npx|node)\b/);
	});

	it("runs no check that could stop the pull request from opening", () => {
		expect(OPEN_PR).toBeGreaterThan(0);
		expect(body.slice(0, OPEN_PR)).not.toMatch(
			/run:\s*pnpm (peers check|run (lint|lint:ci|types|test|test:coverage|knip|build|budget))\s*$/m,
		);
	});

	// A personal token would make its owner the author, and GitHub requests no
	// review from the author: CODEOWNERS' request is the email.
	it("opens the pull request as github-actions[bot]", () => {
		expect(body).toMatch(/^\s*token: \$\{\{ secrets\.GITHUB_TOKEN \}\}\s*$/m);
		expect(body).not.toMatch(/secrets\.(?!GITHUB_TOKEN\b)\w+/);
		expect(readFileSync(resolve(ROOT, ".github", "CODEOWNERS"), "utf8")).toMatch(/^\*\s+@\S+/m);
	});

	it("starts CI only after the pull request is open", () => {
		expect(body.indexOf("gh workflow run ci.yml --ref chore/deps-update")).toBeGreaterThan(OPEN_PR);
	});

	// A review is requested once, when the pull request opens.
	it("comments on a pull request it updated, so the owner hears of it again", () => {
		expect(body).toMatch(
			/if: steps\.pr\.outputs\.pull-request-operation == 'updated'\n(?:.*\n)*?\s*run: gh pr comment "\$PR_NUMBER"/,
		);
	});

	// GitHub delays scheduled runs the most at minute 0.
	it("is scheduled weekly, off the top of the hour", () => {
		const cron = body.match(/- cron: "(\S+) (\S+) \* \* (\d)"/);
		expect(cron).not.toBeNull();
		expect(cron?.[1]).not.toBe("0");
	});
});

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const CI_WORKFLOW = resolve(__dirname, "..", ".github", "workflows", "ci.yml");

/** The workflow's single-line `run:` commands, in the order the job runs them. */
function runCommands(file: string): string[] {
	return readFileSync(file, "utf8")
		.split("\n")
		.map((line) => line.match(/^\s*run:\s+(.+?)\s*$/)?.[1])
		.filter((command): command is string => command !== undefined);
}

describe("CI workflow", () => {
	it("exists", () => {
		expect(existsSync(CI_WORKFLOW)).toBe(true);
	});

	it("triggers on pull requests and on pushes to the default branch", () => {
		const body = readFileSync(CI_WORKFLOW, "utf8");
		expect(body).toMatch(/^\s*pull_request:/m);
		expect(body).toMatch(/^\s*push:/m);
		expect(body).toMatch(/branches:\s*\[\s*main\s*\]/);
	});

	// The gate is only as good as what it runs. Each of these is a distinct
	// failure class a change can introduce.
	it.each(["lint:ci", "types", "test", "knip", "build"])("runs pnpm %s", (script) => {
		const runSteps = readFileSync(CI_WORKFLOW, "utf8")
			.split("\n")
			.filter((line) => /^\s*run:\s/.test(line));
		expect(runSteps).toContainEqual(expect.stringMatching(`pnpm run ${script}\\s*$`));
	});

	it("pins an exact Node version rather than a moving alias", () => {
		const body = readFileSync(CI_WORKFLOW, "utf8");
		const declared = body.match(/^\s*node-version:\s*(\S+)/m)?.[1];
		expect(declared).toBeDefined();
		expect(declared).toMatch(/^\d+\.\d+\.\d+$/);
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

// The types are gitignored, so a workflow that skips this step has no `Env` at
// all and its type check fails. The release job did, on the first push after the
// types left the repository, while CI passed.
describe("every workflow that type-checks", () => {
	const WORKFLOWS = resolve(CI_WORKFLOW, "..");
	const typeChecking = readdirSync(WORKFLOWS).filter((file) =>
		runCommands(resolve(WORKFLOWS, file)).includes("pnpm run types"),
	);

	it("includes the CI and release jobs", () => {
		expect(typeChecking).toEqual(expect.arrayContaining(["ci.yml", "release.yml"]));
	});

	it.each(typeChecking)("%s generates the worker types after install and before that", (file) => {
		const commands = runCommands(resolve(WORKFLOWS, file));
		const typegen = commands.indexOf("pnpm run cf-typegen");
		expect(typegen).toBeGreaterThan(commands.indexOf("pnpm install --frozen-lockfile"));
		expect(typegen).toBeLessThan(commands.indexOf("pnpm run types"));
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
		const body = readFileSync(resolve(__dirname, "..", ".github", "workflows", file), "utf8");
		expect(body).toMatch(new RegExp(`gh workflow run ci\\.yml --ref ${branch}`));
	});

	it.each(BOT_WORKFLOWS)("%s can write to the actions API", (file) => {
		const body = readFileSync(resolve(__dirname, "..", ".github", "workflows", file), "utf8");
		expect(body).toMatch(/^\s*actions:\s*write/m);
	});
});

// The weekly job validates its own bumps before opening a pull request. #40
// passed every check it ran and still broke the build, because the job never
// built and never looked at peers.
describe("weekly deps job", () => {
	const DEPS_WORKFLOW = resolve(__dirname, "..", ".github", "workflows", "deps-update.yml");
	const REFRESH = "pnpm install --no-frozen-lockfile";

	it("checks peer dependencies once the bumped lockfile is resolved", () => {
		const commands = runCommands(DEPS_WORKFLOW);
		expect(commands.indexOf("pnpm peers check")).toBeGreaterThan(commands.indexOf(REFRESH));
	});

	// The runtime types track the installed cf version, so types generated before
	// the bump would check the code against the runtime being replaced.
	it("generates the worker types from the bumped packages before type-checking", () => {
		const commands = runCommands(DEPS_WORKFLOW);
		const typegen = commands.indexOf("pnpm run cf-typegen");
		expect(typegen).toBeGreaterThan(commands.indexOf(REFRESH));
		expect(typegen).toBeLessThan(commands.indexOf("pnpm run types"));
	});

	// The build is the step #40 failed, and the only one the job skipped.
	it("builds the bumped tree before handing the branch to CI", () => {
		const commands = runCommands(DEPS_WORKFLOW);
		const build = commands.indexOf("pnpm run build");
		expect(build).toBeGreaterThan(commands.indexOf(REFRESH));
		expect(build).toBeLessThan(
			commands.findIndex((command) => command.startsWith("gh workflow run ci.yml")),
		);
	});
});

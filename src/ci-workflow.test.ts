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

	it("includes the CI and release jobs", () => {
		expect(typeChecking).toEqual(expect.arrayContaining(["ci.yml", "release.yml"]));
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
	// The other checks never run the bundler, so only a build stops a release of
	// code that cannot be deployed.
	it("builds before it releases", () => {
		const commands = runCommands(resolve(WORKFLOWS, "release.yml"));
		const build = commands.indexOf("pnpm run build");
		expect(build).toBeGreaterThanOrEqual(0);
		expect(build).toBeLessThan(commands.indexOf("npx semantic-release"));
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

// The weekly job validates its own bumps before opening a pull request. #40
// passed every check it ran and still broke the build, because the job never
// built and never looked at peers.
describe("weekly deps job", () => {
	const DEPS_WORKFLOW = resolve(WORKFLOWS, "deps-update.yml");
	const REFRESH = "pnpm install --no-frozen-lockfile";

	it("checks peer dependencies once the bumped lockfile is resolved", () => {
		const commands = runCommands(DEPS_WORKFLOW);
		expect(commands.indexOf("pnpm peers check")).toBeGreaterThan(commands.indexOf(REFRESH));
	});

	// An install generates the worker types, and they track the installed cf
	// version: checking before this one would check against the old runtime.
	it("type-checks once the bumped packages are installed", () => {
		const commands = runCommands(DEPS_WORKFLOW);
		expect(commands).toContain(REFRESH);
		expect(commands.indexOf("pnpm run types")).toBeGreaterThan(commands.indexOf(REFRESH));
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

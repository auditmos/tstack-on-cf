import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SECRET_NAMES } from "@/core/unhandled-error";
import config from "../cloudflare.config";
import { ENVIRONMENTS, secretsFile } from "../scripts/secret-files";

const ROOT = resolve(__dirname, "..");
const RUNBOOK = "docs/release-runbook.md";

function read(file: string): string {
	return readFileSync(resolve(ROOT, file), "utf8");
}

/** Environments that can actually be released, taken from the deploy scripts. */
function releasableEnvironments(): string[] {
	const pkg = JSON.parse(read("package.json")) as { scripts?: Record<string, string> };
	return Object.keys(pkg.scripts ?? {})
		.flatMap((name) => /^deploy:(.+)$/.exec(name)?.[1] ?? [])
		.sort();
}

/** Body of the `###` section whose heading names `env`, up to the next heading. */
function environmentSection(runbook: string, env: string): string {
	const heading = new RegExp(`^###\\s+.*\\b${env}\\b.*$`, "im");
	const start = runbook.search(heading);
	if (start === -1) return "";
	const rest = runbook.slice(runbook.indexOf("\n", start) + 1);
	const end = rest.search(/^#{2,3}\s/m);
	return end === -1 ? rest : rest.slice(0, end);
}

function fencedBlocks(markdown: string): string {
	return [...markdown.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? "").join("\n");
}

describe("release runbook", () => {
	it("exists", () => {
		expect(existsSync(resolve(ROOT, RUNBOOK))).toBe(true);
	});

	it("is listed in the docs index", () => {
		expect(read("docs/README.md")).toContain("release-runbook.md");
	});
});

// A runbook that covers two of three environments is worse than none: it reads
// as complete right up to the environment it forgot. The deploy scripts decide
// what "every environment" means, so adding a fourth fails this until it is
// written up.
describe.each(releasableEnvironments())("release sequence for %s", (env) => {
	const section = environmentSection(read(RUNBOOK), env);

	it("has its own section", () => {
		expect(section.length).toBeGreaterThan(0);
	});

	it.each(["migrat", "build", "deploy", "verif"])("covers %s", (step) => {
		expect(section.toLowerCase()).toContain(step);
	});

	it("orders migration, build, deploy and verification", () => {
		const body = section.toLowerCase();
		const positions = ["migrat", "build", "deploy", "verif"].map((s) => body.indexOf(s));
		expect(positions).toEqual([...positions].sort((a, b) => a - b));
	});
});

// The template ships only dev's migrations, and drizzle-kit's migrate exits 1
// with no message when the folder is missing.
describe("an environment's first migration", () => {
	it.each(ENVIRONMENTS.filter((env) => env !== "dev"))(
		"is generated before %s is migrated",
		(env) => {
			const [generate, migrate] = fencedBlocks(environmentSection(read(RUNBOOK), env)).split("\n");
			expect(generate).toMatch(new RegExp(`^pnpm db:generate:${env} .*# .*first release`));
			expect(migrate).toBe(`pnpm db:migrate:${env}`);
		},
	);
});

// The migration gate is manual on purpose. Written as a decision it survives
// the next person asking why there is no pipeline; written as nothing at all it
// reads like an oversight and gets "fixed" by automating a destructive step.
describe("manual gates are recorded as decisions", () => {
	const runbook = read(RUNBOOK);

	it("explains why migrations are not automated", () => {
		expect(runbook).toMatch(/## .*deliberate|## .*why .*manual/i);
	});

	it("says migrations run before the deploy that needs them", () => {
		expect(runbook.toLowerCase()).toContain("migrat");
	});
});

// Both procedures exist to be followed under pressure by someone who has not
// read this file in three months. Naming the command is the whole point.
describe("recovery and staged rollout name their commands", () => {
	const runbook = read(RUNBOOK);
	const section = (heading: string) =>
		runbook.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";

	it("documents rollback with the command that performs it", () => {
		expect(section("Rolling back")).toContain("cf workers deployments create");
	});

	it("says a rollback takes a while to reach visitors", () => {
		expect(section("Rolling back")).toMatch(/30 seconds/);
	});

	it("says a secret cannot be changed until the latest version is live again", () => {
		expect(section("Once per environment: secrets")).toContain("10215");
		expect(section("Rolling back")).toContain("(#once-per-environment-secrets)");
	});

	it("documents gradual rollout with the command that performs it", () => {
		const rollout = section("Shipping to a fraction of traffic first");
		expect(rollout).toContain("cf workers deployments create");
	});

	it("documents uploading a version without releasing it", () => {
		expect(runbook).toContain("cf workers versions create");
	});
});

// The deploy-time check from #23 is the only thing standing between a missing
// secret and a Worker that starts and then fails every request, so the runbook
// has to say it is there — and name what it checks.
describe("deploy-time secret validation", () => {
	const runbook = read(RUNBOOK);

	it("names the declaration that drives the check", () => {
		expect(runbook).toMatch(/bindings\.secret\(\)/);
	});

	// `cf` lets an empty secret through, and only the build names it, so the
	// first deploy of an environment is a build to read and then the upload.
	it.each(ENVIRONMENTS)("builds %s before the deploy that uploads its secrets", (env) => {
		const build = env === "dev" ? "build" : `build:${env}`;
		expect(fencedBlocks(runbook)).toContain(
			`pnpm ${build}\npnpm deploy:${env} --secrets-file ${secretsFile(env)}\n`,
		);
	});

	it.each(SECRET_NAMES)("names %s", (secret) => {
		expect(runbook).toContain(secret);
	});

	it("says deploy fails when one was never set", () => {
		expect(runbook).toMatch(/never set|unset|not set/i);
	});
});

// A runbook drifts the moment a script is renamed. Every pnpm command it prints
// has to resolve against the manifest, so the rename breaks the build instead
// of breaking a release.
describe("every pnpm command the runbook prints is real", () => {
	const pkg = JSON.parse(read("package.json")) as { scripts?: Record<string, string> };
	const scripts = Object.keys(pkg.scripts ?? {});
	const invoked = [
		...new Set(
			[...fencedBlocks(read(RUNBOOK)).matchAll(/\bpnpm (?:run )?([a-z][\w:.-]*)/g)]
				.map((m) => m[1] ?? "")
				.filter((name) => !["exec", "install", "add", "dlx", "create"].includes(name)),
		),
	];

	it("prints at least one", () => {
		expect(invoked.length).toBeGreaterThan(0);
	});

	it.each(invoked)("%s is a script in the manifest", (name) => {
		expect(scripts).toContain(name);
	});
});

// The docs write `<project>` for the name `init-project` sets, so they hold in
// every project made from this template. What follows it is the config's to decide.
describe("every Worker the docs name is one the config deploys", () => {
	const names = ENVIRONMENTS.map((mode) => {
		const { name, env } = config({ mode, isPreview: false }).worker;
		return name.replace(env.SERVICE_NAME.value, "<project>");
	});

	it.each([RUNBOOK, "README.md"])("in %s", (file) => {
		const named = [...read(file).matchAll(/--worker (\S+)/g)].map((m) => m[1]);
		expect(named.length).toBeGreaterThan(0);
		for (const name of named) expect(names).toContain(name);
	});
});

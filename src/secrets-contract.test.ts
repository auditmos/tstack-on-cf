import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SECRET_NAMES } from "@/core/unhandled-error";
import config from "../cloudflare.config";

const ROOT = resolve(__dirname, "..");
const WORKFLOW_DIR = resolve(ROOT, ".github", "workflows");

/** Names of the secrets a mode's Worker declares. */
function declaredSecrets(mode: string): string[] {
	return Object.entries(config({ mode, isPreview: false }).worker.env)
		.filter(([, binding]) => binding.type === "secret")
		.map(([name]) => name)
		.sort();
}

// The files that hold the values have their own tests: scripts/secret-files.test.ts.
describe("secrets contract", () => {
	// The log redacts only the secrets it knows by name, so a secret added to
	// cloudflare.config.ts but not to SECRET_NAMES would reach the log in clear.
	it.each(["dev", "staging", "production"])("mode %s declares the log's SECRET_NAMES", (mode) => {
		expect(declaredSecrets(mode)).toEqual([...SECRET_NAMES].sort());
	});
});

// Declared secrets make `cf workers types` independent of any gitignored file, so
// the workarounds that existed only because typegen read .dev.vars must be gone.
describe("workflows carry no typegen workarounds", () => {
	const workflows = readdirSync(WORKFLOW_DIR)
		.filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
		.map((f) => [f, readFileSync(resolve(WORKFLOW_DIR, f), "utf8")] as const);

	it("finds workflows to check", () => {
		expect(workflows.length).toBeGreaterThan(0);
	});

	it.each(workflows)("%s does not disable git hooks", (_name, body) => {
		expect(body).not.toMatch(/SKIP_SIMPLE_GIT_HOOKS/);
	});

	it("compat-date workflow regenerates types instead of skipping typegen", () => {
		// Must be an executed `run:` step. The old workaround mentioned cf-typegen
		// in both a comment and the PR body, either of which a loose match accepts.
		const runSteps = readFileSync(resolve(WORKFLOW_DIR, "compat-date.yml"), "utf8")
			.split("\n")
			.filter((line) => /^\s*run:\s/.test(line));
		expect(runSteps.some((line) => /pnpm (run )?cf-typegen/.test(line))).toBe(true);
	});
});

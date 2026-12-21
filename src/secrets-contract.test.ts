import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SECRET_NAMES } from "@/core/unhandled-error";
import config from "../cloudflare.config";

const ROOT = resolve(__dirname, "..");
const WORKFLOW_DIR = resolve(ROOT, ".github", "workflows");

/**
 * The template for `.dev.vars`, named the way Cloudflare's own tooling expects:
 * `<real file>.example`, the same shape as `.env.example`. Deploy-to-Cloudflare
 * reads this name to prompt for a Worker's secrets, so the convention buys
 * something concrete beyond consistency.
 */
const EXAMPLE_VARS = ".dev.vars.example";

/** Names of the bindings of one kind that a mode's Worker declares. */
function declared(mode: string, type: "secret" | "text"): string[] {
	return Object.entries(config({ mode, isPreview: false }).worker.env)
		.filter(([, binding]) => binding.type === type)
		.map(([name]) => name)
		.sort();
}

/** Keys of a dotenv-style file, ignoring comments and blank lines. */
function loadEnvKeys(file: string): string[] {
	return readFileSync(resolve(ROOT, file), "utf8")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !line.startsWith("#"))
		.map((line) => line.split("=")[0]?.trim() ?? "")
		.filter((key) => key.length > 0);
}

describe("secrets contract", () => {
	const exampleKeys = loadEnvKeys(EXAMPLE_VARS).sort();

	// The log redacts only the secrets it knows by name, so a secret added to
	// cloudflare.config.ts but not to SECRET_NAMES would reach the log in clear.
	it.each(["dev", "staging", "prod"])("mode %s declares exactly the log's SECRET_NAMES", (mode) => {
		expect(declared(mode, "secret")).toEqual([...SECRET_NAMES].sort());
	});

	// `.staging.vars` and `.production.vars` start as copies of this template,
	// and a first deploy uploads one whole with `--secrets-file`: a var listed
	// here would become a secret that overrides the config's own value.
	it("lists every secret, and nothing else, in the example vars template", () => {
		expect(exampleKeys).toEqual(declared("dev", "secret"));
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

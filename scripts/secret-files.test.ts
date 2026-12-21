import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import cloudflareConfig from "../cloudflare.config";
import { checkSecretsFile, ENVIRONMENTS, secretsFile } from "./secret-files";
import { localSecrets, requireMode } from "./vite-guards";

const ROOT = resolve(__dirname, "..");
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

const SECRETS = ENVIRONMENTS.map(secretsFile);
/** Every file that holds a credential: the Worker's secrets, and `cf`'s own login. */
const FILES = [...SECRETS, ".env"];
const EXAMPLES = FILES.map((file) => `${file}.example`);

/** A value per secret, each recognisable, so a test can prove none is ever printed. */
const COMPLETE = {
	DATABASE_HOST: "uniq-host",
	DATABASE_USERNAME: "uniq-user",
	DATABASE_PASSWORD: "uniq-pass",
};

const temporary: string[] = [];

function temporaryDir(): string {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "secret-files-"));
	temporary.push(dir);
	return dir;
}

/** A directory holding the given secrets files. */
function withFiles(files: Record<string, Record<string, string>>): string {
	const dir = temporaryDir();
	for (const [name, values] of Object.entries(files)) {
		const lines = Object.entries(values).map(([key, value]) => `${key}="${value}"`);
		writeFileSync(join(dir, name), lines.join("\n"));
	}
	return dir;
}

afterEach(() => {
	for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("one secrets file per environment", () => {
	it("is named the way Vite and cf look for it", () => {
		expect(SECRETS).toEqual([".dev.vars", ".dev.vars.staging", ".dev.vars.production"]);
	});

	it.each(ENVIRONMENTS)("has an example for %s listing exactly its declared secrets", (mode) => {
		const { env } = cloudflareConfig({ mode, isPreview: false }).worker;
		const declared = Object.entries(env).flatMap(([name, { type }]) =>
			type === "secret" ? name : [],
		);
		const example = parseEnv(read(`${secretsFile(mode)}.example`));
		expect(Object.keys(example).sort()).toEqual(declared.sort());
	});

	// A placeholder passes every check for an empty value, and would be deployed.
	it.each(EXAMPLES)("%s carries no value", (file) => {
		expect(Object.values(parseEnv(read(file))).filter((value) => value !== "")).toEqual([]);
	});
});

describe("what git may commit", () => {
	const ignored = (file: string): boolean =>
		spawnSync("git", ["check-ignore", "--quiet", "--no-index", file], { cwd: ROOT }).status === 0;

	// The last two are the names used before the move to `.dev.vars.<env>`.
	it.each([...FILES, ".staging.vars", ".production.vars"])("never %s", (file) => {
		expect(ignored(file)).toBe(true);
	});

	it.each(EXAMPLES)("%s", (file) => {
		expect(ignored(file)).toBe(false);
	});
});

describe("what a coding agent may read", () => {
	// Claude Code reads its deny rules as gitignore patterns, so git can judge them.
	const denied = (file: string): boolean => {
		const { permissions } = JSON.parse(read(".claude/settings.json")) as {
			permissions: { deny: string[] };
		};
		const patterns = permissions.deny.flatMap((rule) => /^Read\((.+)\)$/.exec(rule)?.[1] ?? []);
		const dir = temporaryDir();
		execFileSync("git", ["init", "--quiet"], { cwd: dir });
		writeFileSync(join(dir, ".gitignore"), patterns.join("\n"));
		return spawnSync("git", ["check-ignore", "--quiet", file], { cwd: dir }).status === 0;
	};

	it.each([...FILES, ".staging.vars", ".production.vars"])("never %s", (file) => {
		expect(denied(file)).toBe(true);
	});

	it.each(EXAMPLES)("%s", (file) => {
		expect(denied(file)).toBe(false);
	});
});

describe("package.json scripts", () => {
	const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
	const database = Object.keys(scripts).filter((name) => name.startsWith("db:"));

	// One file per environment, so a migration and the Worker cannot use two databases.
	it.each(database)("%s connects with its environment's file", (name) => {
		const environment = ENVIRONMENTS.find((candidate) => name.endsWith(`:${candidate}`)) ?? "dev";
		expect(/ -f (\S+)/.exec(scripts[name] ?? "")?.[1]).toBe(secretsFile(environment));
	});

	// `cf` uploads an empty secret as it is. The check has to come before the build
	// and the upload, joined so that its failure stops both.
	it.each(ENVIRONMENTS)("first-deploy:%s checks the file it uploads", (mode) => {
		const build = mode === "dev" ? "build" : `build:${mode}`;
		expect(scripts[`first-deploy:${mode}`]).toBe(
			`pnpm run check:secrets ${mode} && pnpm run ${build} && cf deploy --prebuilt --mode ${mode} --secrets-file ${secretsFile(mode)}`,
		);
	});
});

describe("checkSecretsFile", () => {
	it("finds nothing wrong with a complete file", () => {
		const root = withFiles({ ".dev.vars.staging": COMPLETE });
		expect(checkSecretsFile("staging", root)).toEqual([]);
	});

	it("reports a file that is not there, and the example to start from", () => {
		expect(checkSecretsFile("staging", temporaryDir())).toEqual([
			"not found, copy it from .dev.vars.staging.example",
		]);
	});

	it.each(["", "   "])("names a secret left as %j", (value) => {
		const root = withFiles({ ".dev.vars": { ...COMPLETE, DATABASE_HOST: value } });
		expect(checkSecretsFile("dev", root)).toEqual(["empty: DATABASE_HOST"]);
	});

	it("names a declared secret the file leaves out", () => {
		const { DATABASE_PASSWORD: _, ...rest } = COMPLETE;
		const root = withFiles({ ".dev.vars.production": rest });
		expect(checkSecretsFile("production", root)).toEqual(["missing: DATABASE_PASSWORD"]);
	});

	// Uploaded as a secret, it would override the value in cloudflare.config.ts.
	it("names a key that is not a declared secret", () => {
		const root = withFiles({ ".dev.vars.staging": { ...COMPLETE, CLOUDFLARE_ENV: "dev" } });
		expect(checkSecretsFile("staging", root)).toEqual([
			"not a secret in cloudflare.config.ts: CLOUDFLARE_ENV",
		]);
	});

	it("never falls back to another environment's file", () => {
		const root = withFiles({ ".dev.vars": COMPLETE });
		expect(checkSecretsFile("production", root)).toHaveLength(1);
	});
});

describe("pnpm check:secrets", () => {
	const run = (cwd: string, ...args: string[]) => {
		const { status, stdout, stderr } = spawnSync(
			join(ROOT, "node_modules/.bin/tsx"),
			[join(ROOT, "scripts/secret-files.ts"), ...args],
			{ cwd, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" },
		);
		return { status, output: stdout + stderr };
	};

	it("passes for the environment asked about, whatever the others look like", () => {
		const { status, output } = run(withFiles({ ".dev.vars.staging": COMPLETE }), "staging");
		expect(output).toContain(".dev.vars.staging");
		expect(status).toBe(0);
	}, 40_000);

	it("checks every environment by default, fails, and prints no value", () => {
		const root = withFiles({
			".dev.vars": COMPLETE,
			".dev.vars.staging": { ...COMPLETE, DATABASE_PASSWORD: "", EXTRA: "uniq-extra" },
		});
		const { status, output } = run(root);
		expect(status).toBe(1);
		for (const file of SECRETS) expect(output).toContain(file);
		expect(output).toContain("DATABASE_PASSWORD");
		expect(output).not.toContain("uniq-");
	}, 40_000);

	it("refuses an environment that does not exist", () => {
		const { status, output } = run(temporaryDir(), "prod");
		expect(output).toContain("dev, staging, production");
		expect(status).toBe(1);
	}, 40_000);
});

describe("the warnings of a dev server and a build", () => {
	/** What a run of `command` in `mode` warns about, given these secrets files. */
	function warnings(
		command: "serve" | "build",
		mode: string,
		files: Record<string, Record<string, string>>,
	): string[] {
		const seen: string[] = [];
		const logger = { warn: (message: string) => seen.push(message) };
		const config = { command, envDir: withFiles(files), logger, mode };
		for (const name of ["client", "ssr"]) {
			localSecrets.buildStart.call({ environment: { name, config } });
		}
		return seen;
	}

	it("are none for complete files", () => {
		expect(warnings("serve", "development", { ".dev.vars": COMPLETE })).toEqual([]);
		expect(warnings("build", "staging", { ".dev.vars.staging": COMPLETE })).toEqual([]);
	});

	it("name the file and the problem, and never a value", () => {
		const values = { ...COMPLETE, DATABASE_HOST: "", EXTRA: "uniq-extra" };
		expect(warnings("build", "staging", { ".dev.vars.staging": values })).toEqual([
			".dev.vars.staging: empty: DATABASE_HOST",
			".dev.vars.staging: not a secret in cloudflare.config.ts: EXTRA",
		]);
	});

	it("are about the one file the mode picks", () => {
		const files = { ".dev.vars": { DATABASE_HOST: "" }, ".dev.vars.staging": COMPLETE };
		expect(warnings("serve", "staging", files)).toEqual([]);
	});

	it("leave .dev.vars out of a build for another environment", () => {
		expect(warnings("build", "staging", { ".dev.vars": { DATABASE_HOST: "" } })).toEqual([]);
	});

	it("are none without a file, as in CI", () => {
		expect(warnings("build", "production", {})).toEqual([]);
		expect(warnings("serve", "development", {})).toEqual([]);
	});
});

describe("a production build is asked for by name", () => {
	/** Runs the guard as `vite build <args>` would. */
	function build(mode: string, ...args: string[]): void {
		const { argv } = process;
		process.argv = ["node", "vite", "build", ...args];
		try {
			requireMode.config({}, { mode });
		} finally {
			process.argv = argv;
		}
	}

	it.each([
		["no mode", []],
		["an empty one, as from `--mode $UNSET`", ["--mode"]],
		["another flag where the mode belongs", ["--mode", "--force"]],
	])("refuses %s", (_label, args) => {
		expect(() => build("production", ...args)).toThrow(/--mode dev, staging or production/);
	});

	it.each(ENVIRONMENTS)("accepts --mode %s", (mode) => {
		expect(() => build(mode, "--mode", mode)).not.toThrow();
		expect(() => build(mode, `--mode=${mode}`)).not.toThrow();
	});

	// The real commands: the guard is only worth something if vite.config.ts uses it,
	// and if `cf` does not start filling in a mode of its own.
	it.each([
		["vite", ["build"]],
		["cf", ["deploy", "--dry-run"]],
	])(
		"stops a bare `%s`",
		(command, args) => {
			const { status, stdout, stderr } = spawnSync(join(ROOT, "node_modules/.bin", command), args, {
				cwd: ROOT,
				encoding: "utf8",
				env: { ...process.env, CF_SEND_TELEMETRY: "false", CI: "1" },
				timeout: 60_000,
				killSignal: "SIGKILL",
			});
			expect(stdout + stderr).toContain("Name the environment to build for");
			expect(status).toBeGreaterThan(0);
		},
		70_000,
	);
});

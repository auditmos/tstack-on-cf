import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ENV_FILES, fanoutEnv } from "./init-project";

const ROOT = resolve(__dirname, "..");
const CONFIG = "cloudflare.config.ts";

describe("pnpm init-project", () => {
	let root: string;

	/** Runs the copied script and answers its one question. */
	function run(name: string) {
		return spawnSync(join(ROOT, "node_modules/.bin/tsx"), [join(root, "scripts/init-project.ts")], {
			input: `${name}\n`,
			encoding: "utf8",
			timeout: 30_000,
			killSignal: "SIGKILL",
		});
	}

	const read = (file: string): string => readFileSync(join(root, file), "utf8");

	beforeEach(() => {
		root = mkdtempSync(join(realpathSync(tmpdir()), "init-project-"));
		for (const file of ["package.json", CONFIG, "scripts"]) {
			cpSync(join(ROOT, file), join(root, file), { recursive: true });
		}
		symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
	});

	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it("gives the name to the package, every Worker and the readiness response", async () => {
		const { status, stdout } = run("my-app");
		expect(stdout).toContain('Project "my-app" initialized');
		expect(status).toBe(0);
		expect(JSON.parse(read("package.json")).name).toBe("my-app");

		const { default: config } = await import(pathToFileURL(join(root, CONFIG)).href);
		for (const mode of ["dev", "staging", "production"]) {
			const { name, env } = config({ mode, isPreview: false }).worker;
			expect(name).toBe(`my-app-${mode}`);
			expect(env.SERVICE_NAME.value).toBe("my-app");
		}
	}, 40_000);

	// Replacing the old name wherever it occurs would find it again inside the new
	// one, on every run: my-tstack-on-cf, then my-my-tstack-on-cf.
	it("changes nothing on a second run, even when the name contains the template's", () => {
		const template = JSON.parse(read("package.json")).name as string;
		run(`my-${template}`);
		const first = [read("package.json"), read(CONFIG)];
		expect(first[1]).toContain(`"my-${template}"`);

		expect(run(`my-${template}`).status).toBe(0);
		expect([read("package.json"), read(CONFIG)]).toEqual(first);
	}, 70_000);

	it("replaces the first name when it is run again with another", () => {
		run("first-name");
		run("second-name");
		expect(JSON.parse(read("package.json")).name).toBe("second-name");
		expect(read(CONFIG)).toContain('"second-name"');
		expect(read(CONFIG)).not.toContain("first-name");
	}, 70_000);

	it("refuses a name that is not kebab-case, and changes nothing", () => {
		const before = read(CONFIG);
		expect(run("My App").status).toBe(1);
		expect(read(CONFIG)).toBe(before);
	}, 40_000);
});

describe("env template fan-out", () => {
	// Renaming a template without renaming it here leaves the bootstrap step
	// reporting "no-template" for every file a cloner needs, and it reports that
	// as a normal outcome rather than an error.
	it.each(ENV_FILES)("ships the example it promises to copy to %s", (file) => {
		expect(existsSync(resolve(ROOT, `${file}.example`))).toBe(true);
	});

	it("creates every file the README tells you to fill", () => {
		expect(ENV_FILES).toEqual([".env", ".dev.vars", ".dev.vars.staging", ".dev.vars.production"]);
	});

	describe("copying", () => {
		let root: string;

		beforeEach(() => {
			root = mkdtempSync(join(tmpdir(), "init-project-"));
			writeFileSync(join(root, ".dev.vars.example"), 'DATABASE_HOST=""\n');
		});

		afterEach(() => {
			rmSync(root, { recursive: true, force: true });
		});

		it("copies the template to a target that is not there yet", () => {
			expect(fanoutEnv(".dev.vars", root)).toBe("copied");
			expect(readFileSync(join(root, ".dev.vars"), "utf8")).toBe('DATABASE_HOST=""\n');
		});

		// The second run happens after someone has filled in real credentials.
		it("leaves a filled-in target alone on a re-run", () => {
			writeFileSync(join(root, ".dev.vars"), 'DATABASE_HOST="real"\n');

			expect(fanoutEnv(".dev.vars", root)).toBe("skipped");
			expect(readFileSync(join(root, ".dev.vars"), "utf8")).toBe('DATABASE_HOST="real"\n');
		});

		it("reports a missing template rather than writing an empty file", () => {
			expect(fanoutEnv(".gone", root)).toBe("no-template");
			expect(existsSync(join(root, ".gone"))).toBe(false);
		});
	});
});

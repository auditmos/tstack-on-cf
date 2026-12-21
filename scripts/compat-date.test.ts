import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { installedRuntimes } from "./compat-date";
import { readCompatibilityDate, replaceCompatibilityDate } from "./compat-date-lib";

const ROOT = resolve(__dirname, "..");
const DATED_FILES = ["cloudflare.config.ts", "README.md"];
const STALE = "2025-01-01";

/**
 * The newest date each local tool accepts, read from the workerd its miniflare
 * launches. Resolving `workerd` from the tool itself is wrong: under pnpm that
 * finds the hoisted copy, which can be another version than the one that starts.
 */
function launchedRuntimeDates(): Record<string, string> {
	const from = (dir: string) => createRequire(join(realpathSync(dir), "package.json"));
	const dates: Record<string, string> = {};
	for (const tool of ["cf", "@cloudflare/vite-plugin", "@cloudflare/vitest-plugin"]) {
		const entry = realpathSync(from(join(ROOT, "node_modules", tool)).resolve("miniflare"));
		const marker = "/node_modules/miniflare/";
		const miniflare = entry.slice(0, entry.lastIndexOf(marker) + marker.length - 1);
		const workerd = from(miniflare)("workerd") as { compatibilityDate?: unknown };
		dates[tool] = String(workerd.compatibilityDate);
	}
	return dates;
}

describe("the installed runtimes", () => {
	const supported = installedRuntimes(ROOT).map((runtime) => runtime.compatibilityDate);

	it.each(Object.entries(launchedRuntimeDates()))("include the one %s launches", (_tool, date) => {
		expect(supported).toContain(date);
	});

	// workerd refuses to start on a date past its own, so a hand bump too far
	// breaks `vite dev` and the worker tests. The bot caps only its own bumps.
	it("all support the committed compatibilityDate", () => {
		const config = readFileSync(join(ROOT, "cloudflare.config.ts"), "utf8");
		const current = readCompatibilityDate(config, "cloudflare.config.ts");
		expect(supported.filter((date) => date < current)).toEqual([]);
	});
});

const checkouts: string[] = [];

/** The files the script edits, dated `date`, and a `pnpm` that lists one workerd. */
function checkoutAt(date: string, workerdDate?: string): string {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "compat-date-"));
	checkouts.push(dir);
	for (const file of DATED_FILES) {
		const source = readFileSync(join(ROOT, file), "utf8");
		writeFileSync(join(dir, file), replaceCompatibilityDate(source, date, file));
	}

	const path = join(dir, "workerd");
	mkdirSync(path);
	writeFileSync(
		join(path, "index.js"),
		`module.exports = { compatibilityDate: "${workerdDate}" };`,
	);
	const dependencies = workerdDate ? { workerd: { version: "1.fake", path } } : {};
	writeFileSync(join(dir, "ls.json"), JSON.stringify([{ name: "app", path: dir, dependencies }]));
	mkdirSync(join(dir, "bin"));
	writeFileSync(join(dir, "bin", "pnpm"), `#!/bin/sh\ncat "${dir}/ls.json"\n`);
	chmodSync(join(dir, "bin", "pnpm"), 0o755);
	return dir;
}

/** Runs the script in `dir` as the workflow does. */
function runScript(dir: string) {
	const files = { GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary") };
	for (const file of Object.values(files)) writeFileSync(file, "");
	const { status, stdout, stderr } = spawnSync(
		join(ROOT, "node_modules/.bin/tsx"),
		[join(ROOT, "scripts/compat-date.ts")],
		{
			cwd: dir,
			encoding: "utf8",
			env: {
				...process.env,
				...files,
				PATH: `${join(dir, "bin")}:${process.env.PATH}`,
				STALE_THRESHOLD_DAYS: "90",
			},
			timeout: 30_000,
			killSignal: "SIGKILL",
		},
	);
	const outputs = readFileSync(files.GITHUB_OUTPUT, "utf8").trim().split("\n");
	return {
		status,
		stdout,
		stderr,
		outputs: Object.fromEntries(outputs.map((line) => line.split("="))) as Record<string, string>,
		summary: readFileSync(files.GITHUB_STEP_SUMMARY, "utf8"),
	};
}

const datesIn = (dir: string): string[] =>
	DATED_FILES.map((file) => readCompatibilityDate(readFileSync(join(dir, file), "utf8"), file));

afterEach(() => {
	for (const dir of checkouts.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("compat-date script", () => {
	// The README quotes the config, and src/readme-truth.test.ts fails when they
	// disagree: a bump of one alone would open a pull request that fails its CI.
	it("moves a stale date in the config and the README to what the runtime supports", () => {
		const dir = checkoutAt(STALE, "2025-06-01");
		const run = runScript(dir);
		expect(run.status, run.stderr).toBe(0);
		expect(datesIn(dir)).toEqual(["2025-06-01", "2025-06-01"]);
		expect(run.outputs).toMatchObject({
			bump: "true",
			current: STALE,
			target: "2025-06-01",
			limited_by: "workerd 1.fake",
		});
		expect(run.stdout).toMatch(/^::warning title=compatibilityDate still stale::/m);
		expect(run.summary).toContain("| workerd 1.fake | `2025-06-01` |");
	}, 40_000);

	it("sets every step output the workflow reads", () => {
		const workflow = readFileSync(join(ROOT, ".github/workflows/compat-date.yml"), "utf8");
		const read = [...workflow.matchAll(/steps\.plan\.outputs\.(\w+)/g)].map((match) => match[1]);
		const { outputs } = runScript(checkoutAt(STALE, "2025-06-01"));
		expect(read).toContain("bump");
		expect(read.filter((name) => !outputs[name ?? ""])).toEqual([]);
	}, 40_000);

	it("changes nothing while the date is fresh", () => {
		const today = new Date().toISOString().slice(0, 10);
		const dir = checkoutAt(today, "2025-06-01");
		const run = runScript(dir);
		expect(run.status, run.stderr).toBe(0);
		expect(datesIn(dir)).toEqual([today, today]);
		expect(run.outputs.bump).toBe("false");
		expect(run.stdout).not.toContain("::warning");
	}, 40_000);

	// A red run every week would ask for a date nobody can set yet.
	it("warns and stays green when no runtime supports a newer date", () => {
		const dir = checkoutAt(STALE, STALE);
		const run = runScript(dir);
		expect(run.status, run.stderr).toBe(0);
		expect(run.stdout).toMatch(
			/^::warning title=compatibilityDate cannot move::.*workerd 1\.fake/m,
		);
		expect(run.outputs.bump).toBe("false");
		expect(datesIn(dir)).toEqual([STALE, STALE]);
	}, 40_000);

	it("fails and edits neither file when the README has no date to move", () => {
		const dir = checkoutAt(STALE, "2025-06-01");
		writeFileSync(join(dir, "README.md"), "# Template\n");
		const run = runScript(dir);
		expect(run.status).not.toBe(0);
		expect(run.stderr).toContain("README.md has 0 compatibilityDate");
		expect(readFileSync(join(dir, "cloudflare.config.ts"), "utf8")).toContain(STALE);
		expect(run.outputs.bump).not.toBe("true");
	}, 40_000);

	// No installed runtime must never read as "no limit".
	it("fails without editing anything when no workerd is installed", () => {
		const dir = checkoutAt(STALE);
		const run = runScript(dir);
		expect(run.status).not.toBe(0);
		expect(run.stderr).toContain("found no workerd");
		expect(datesIn(dir)).toEqual([STALE, STALE]);
	}, 40_000);
});

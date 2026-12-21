import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const body = readFileSync(resolve(ROOT, ".github", "workflows", "compat-date.yml"), "utf8");

/** The workflow's steps, each as its own block of text, in the order they run. */
const steps = body.split(/\n(?= *- name:)/).slice(1);

/** Position of the step running exactly `command`, -1 when there is none. */
const stepRunning = (command: string): number =>
	steps.findIndex((step) => step.match(/^\s*run:\s*(.+?)\s*$/m)?.[1] === command);

const install = stepRunning("pnpm install --frozen-lockfile");
const bump = stepRunning("pnpm exec tsx scripts/compat-date.ts");
const openPr = steps.findIndex((step) => /uses:\s*peter-evans\/create-pull-request@/.test(step));

// What the script does has its own tests: scripts/compat-date.test.ts.
describe("compat-date workflow", () => {
	it("bumps with the checked-in script, under the id later steps read", () => {
		expect(existsSync(resolve(ROOT, "scripts", "compat-date.ts"))).toBe(true);
		expect(steps[bump]).toMatch(/^\s*id:\s*plan$/m);
	});

	// The script reads the installed workerd, so in a fresh CI checkout it needs
	// node_modules before it runs, whether or not it ends up bumping.
	it("installs dependencies before the script, on every run", () => {
		expect(install).toBeGreaterThanOrEqual(0);
		expect(install).toBeLessThan(bump);
		expect(steps[install]).not.toMatch(/^\s*if:/m);
	});

	// The config changes after the install, so the types the install generated are
	// for the old date.
	it("regenerates the worker types between the bump and the type check", () => {
		const typegen = stepRunning("pnpm run cf-typegen");
		expect(typegen).toBeGreaterThan(bump);
		expect(typegen).toBeLessThan(stepRunning("pnpm run types"));
	});

	it.each(["lint:ci", "types", "test", "knip", "build"])(
		"validates the bump with pnpm %s before opening the pull request",
		(script) => {
			const check = stepRunning(`pnpm run ${script}`);
			expect(check).toBeGreaterThan(bump);
			expect(check).toBeLessThan(openPr);
		},
	);

	it("does nothing after the script when there is no bump", () => {
		const later = steps.slice(bump + 1, openPr + 1);
		expect(later.length).toBeGreaterThan(0);
		for (const step of later) {
			expect(step).toMatch(/^\s*if: steps\.plan\.outputs\.bump == 'true'$/m);
		}
	});
});

/**
 * Moves a stale `compatibilityDate` as far as every installed workerd supports,
 * for .github/workflows/compat-date.yml. compat-date-lib.ts makes the decision;
 * this file reads, writes and reports it.
 *
 *   pnpm exec tsx scripts/compat-date.ts    edits nothing while the date is fresh
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
	planCompatibilityDate,
	type Runtime,
	readCompatibilityDate,
	replaceCompatibilityDate,
	workerdPackages,
} from "./compat-date-lib";

const CONFIG = "cloudflare.config.ts";
/** The README quotes the config, and src/readme-truth.test.ts fails when they disagree. */
const DATED_FILES = [CONFIG, "README.md"];

const load = createRequire(import.meta.url);

/** Every installed workerd and the newest date it supports, as its package exports it. */
export function installedRuntimes(root: string): Runtime[] {
	const json = execFileSync("pnpm", ["ls", "workerd", "--depth", "99", "--json"], {
		cwd: root,
		encoding: "utf8",
	});
	return workerdPackages(json).map(({ version, path }) => ({
		version,
		compatibilityDate: String((load(path) as { compatibilityDate?: unknown }).compatibilityDate),
	}));
}

/** Writes `target` into every dated file, or into none when one has no date to move. */
function writeDate(target: string): void {
	const updated = DATED_FILES.map((file) => ({
		file,
		source: replaceCompatibilityDate(readFileSync(file, "utf8"), target, file),
	}));
	for (const { file, source } of updated) writeFileSync(file, source);
}

type Plan = ReturnType<typeof planCompatibilityDate>;

/** The decision in words, and the warning it deserves, if any. */
function describePlan(plan: Plan): { decision: string; warning?: string } {
	const update = "Update the package that pins it (`pnpm why workerd`)";
	switch (plan.kind) {
		case "fresh":
			return { decision: `${plan.current} is ${plan.ageDays} days old: nothing to do` };
		case "bump":
			return {
				decision: `${plan.current} (${plan.ageDays} days old) → ${plan.target}, limited by ${plan.limitedBy}`,
				warning: plan.stillStale
					? `still stale::${plan.target} is as far as ${plan.limitedBy} goes. ${update}`
					: undefined,
			};
		case "blocked": {
			const decision = `${plan.current} is ${plan.ageDays} days old, but ${plan.limitedBy} supports nothing past ${plan.newestSupported}. ${update}`;
			return { decision, warning: `cannot move::${decision}` };
		}
	}
}

/** For the workflow: the step outputs and the job summary. */
function reportToActions(plan: Plan, decision: string, runtimes: readonly Runtime[]): void {
	const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
	if (GITHUB_OUTPUT) {
		const outputs = {
			bump: plan.kind === "bump",
			current: plan.current,
			age_days: plan.ageDays,
			...(plan.kind === "bump" ? { target: plan.target, limited_by: plan.limitedBy } : {}),
		};
		const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`);
		appendFileSync(GITHUB_OUTPUT, lines.join(""));
	}
	if (GITHUB_STEP_SUMMARY) {
		const rows = runtimes.map((r) => `| workerd ${r.version} | \`${r.compatibilityDate}\` |`);
		const table = ["| Runtime | Supports up to |", "| --- | --- |", ...rows];
		appendFileSync(
			GITHUB_STEP_SUMMARY,
			`## compatibilityDate\n\n${decision}\n\n${table.join("\n")}\n`,
		);
	}
}

function main(): void {
	const runtimes = installedRuntimes(process.cwd());
	const plan = planCompatibilityDate({
		current: readCompatibilityDate(readFileSync(CONFIG, "utf8"), CONFIG),
		today: new Date().toISOString().slice(0, 10),
		runtimes,
		staleThresholdDays: Number(process.env.STALE_THRESHOLD_DAYS || "90"),
	});
	if (plan.kind === "bump") writeDate(plan.target);

	const { decision, warning } = describePlan(plan);
	console.log(`compatibilityDate: ${decision}`);
	// A workflow command: GitHub shows it on the run without failing it.
	if (warning) console.log(`::warning title=compatibilityDate ${warning}`);
	reportToActions(plan, decision, runtimes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

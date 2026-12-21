#!/usr/bin/env tsx
/**
 * One-shot project bootstrap. Idempotent — safe to re-run.
 *
 * 1. Prompt once for kebab-case project name.
 * 2. Rename the project in package.json, cloudflare.config.ts and the docs that
 *    quote it (skip if already renamed).
 * 3. Warn if cloudflare.config.ts has no Worker for a deployed mode.
 * 4. Fan out *.example templates into per-environment files (skip if exists).
 * 5. Print a next-steps checklist.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import cloudflareConfig from "../cloudflare.config";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ORIGINAL_WORKER_NAME = "tanstack-start-app";

type RenameTarget =
	| { file: string; mode: "package-name" }
	| { file: string; mode: "all-occurrences"; needle: string };
type EnvTemplate = { template: string; targets: string[] };
type RenameResult = "renamed" | "skipped" | "missing";
type FanoutResult = "copied" | "skipped" | "no-template";

const RENAME_TARGETS: RenameTarget[] = [
	{ file: "package.json", mode: "package-name" },
	{ file: "cloudflare.config.ts", mode: "all-occurrences", needle: ORIGINAL_WORKER_NAME },
	{ file: "README.md", mode: "all-occurrences", needle: ORIGINAL_WORKER_NAME },
	{ file: "docs/release-runbook.md", mode: "all-occurrences", needle: ORIGINAL_WORKER_NAME },
];

/**
 * Committed templates, and the per-environment files each one becomes. Both
 * follow the `<real file>.example` convention, so which template produces which
 * file is readable without consulting this list.
 */
export const ENV_TEMPLATES: EnvTemplate[] = [
	{ template: ".env.example", targets: [".env"] },
	{ template: ".dev.vars.example", targets: [".dev.vars", ".staging.vars", ".production.vars"] },
];

const DEPLOYED_MODES = ["staging", "prod"];

const NEXT_STEPS = [
	"Fill DB credentials in .dev.vars / .staging.vars / .production.vars",
	"  Get from https://console.neon.tech (DATABASE_HOST/USERNAME/PASSWORD).",
	"(optional) Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN in .env",
	"  or run `pnpm exec cf auth login` instead.",
	"Run migrations: pnpm run db:generate:dev && pnpm run db:migrate:dev",
	"Start dev: pnpm run dev",
];

// ── helpers ──────────────────────────────────────────────────────────

async function prompt(question: string): Promise<string> {
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	return new Promise((resolve) => {
		rl.question(question, (answer) => {
			rl.close();
			resolve(answer.trim());
		});
	});
}

function readJson<T = unknown>(file: string): T {
	return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
}

function writeJson(file: string, value: unknown): void {
	fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`, "utf-8");
}

function renamePackageJson(file: string, name: string): "renamed" | "skipped" {
	const pkg = readJson<{ name?: string }>(file);
	if (pkg.name === name) return "skipped";
	pkg.name = name;
	writeJson(file, pkg);
	return "renamed";
}

function renameAllOccurrences(file: string, name: string, needle: string): "renamed" | "skipped" {
	const content = fs.readFileSync(file, "utf-8");
	const replaced = content.replaceAll(needle, name);
	if (replaced === content) return "skipped";
	fs.writeFileSync(file, replaced, "utf-8");
	return "renamed";
}

function applyRename(target: RenameTarget, name: string, root: string): RenameResult {
	const file = path.join(root, target.file);
	if (!fs.existsSync(file)) return "missing";
	if (target.mode === "package-name") return renamePackageJson(file, name);
	return renameAllOccurrences(file, name, target.needle);
}

/** Rewrites every reference to the template's name, reporting per file. */
export function renameProject(
	name: string,
	root: string = ROOT,
): { file: string; result: RenameResult }[] {
	return RENAME_TARGETS.map((target) => ({
		file: target.file,
		result: applyRename(target, name, root),
	}));
}

/** Modes for which cloudflare.config.ts throws instead of naming a Worker. */
function modesWithoutWorker(modes: string[]): string[] {
	return modes.filter((mode) => {
		try {
			return !cloudflareConfig({ mode, isPreview: false }).worker.name;
		} catch {
			return true;
		}
	});
}

/**
 * Copies one template to one target, unless the target is already there.
 *
 * Never overwriting is what makes the whole script re-runnable: by the second
 * run the targets hold real credentials, and a bootstrap step that clobbers
 * them is worse than one that was never run.
 */
export function fanoutEnv(template: string, target: string, root: string = ROOT): FanoutResult {
	const templatePath = path.join(root, template);
	const targetPath = path.join(root, target);
	if (!fs.existsSync(templatePath)) return "no-template";
	if (fs.existsSync(targetPath)) return "skipped";
	fs.mkdirSync(path.dirname(targetPath), { recursive: true });
	fs.copyFileSync(templatePath, targetPath);
	return "copied";
}

function symbolFor(result: RenameResult | FanoutResult): string {
	if (result === "renamed" || result === "copied") return "✓";
	if (result === "skipped") return "·";
	return "✗";
}

// ── steps ────────────────────────────────────────────────────────────

function stepRename(name: string): void {
	console.log("[1/4] Rename project references");
	for (const { file, result } of renameProject(name)) {
		console.log(`      ${symbolFor(result)} ${file} (${result})`);
	}
}

function stepVerifyModes(): void {
	console.log("\n[2/4] Verify deployed modes");
	const missing = modesWithoutWorker(DEPLOYED_MODES);
	if (missing.length === 0) {
		console.log(`      ✓ cloudflare.config.ts has a Worker for ${DEPLOYED_MODES.join(", ")}`);
		return;
	}
	for (const mode of missing)
		console.log(`      ⚠ cloudflare.config.ts: no Worker for mode "${mode}"`);
	console.log("      (warn-only — script does not modify the config's structure)");
}

function stepFanoutEnv(): void {
	console.log("\n[3/4] Create per-environment env files");
	for (const { template, targets } of ENV_TEMPLATES) {
		for (const target of targets) {
			const result = fanoutEnv(template, target);
			const detail = result === "copied" ? `from ${template}` : result;
			console.log(`      ${symbolFor(result)} ${target} (${detail})`);
		}
	}
}

function stepNextSteps(name: string): void {
	console.log("\n[4/4] Next steps:\n");
	for (const step of NEXT_STEPS) console.log(`  ${step}`);
	console.log(
		`\n✓ Project "${name}" initialized. Re-run anytime — already-applied steps are skipped.`,
	);
}

// ── main ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
	const name = await prompt("Project name (kebab-case): ");
	if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
		console.error("✗ Invalid name. Must be kebab-case (e.g. my-app).");
		process.exit(1);
	}

	console.log(`\n→ Initializing project: ${name}\n`);
	stepRename(name);
	stepVerifyModes();
	stepFanoutEnv();
	stepNextSteps(name);
}

// Only when run as a command. Importing this file — as the tests do — must not
// leave a prompt waiting on stdin.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}

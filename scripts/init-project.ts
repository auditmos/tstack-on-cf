#!/usr/bin/env tsx
/**
 * One-shot project bootstrap. Idempotent — safe to re-run.
 *
 * 1. Prompt once for kebab-case project name.
 * 2. Set the name in package.json and cloudflare.config.ts (skip if already set).
 * 3. Warn if cloudflare.config.ts has no Worker for a deployed mode.
 * 4. Create cf's .env and each environment's secrets file from its *.example (skip if exists).
 * 5. Print a next-steps checklist.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import cloudflareConfig from "../cloudflare.config";
import { ENVIRONMENTS, secretsFile } from "./secret-files";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type RenameTarget = { file: string; mode: "package-name" | "project-name-constant" };
type RenameResult = "renamed" | "skipped" | "missing";
type FanoutResult = "copied" | "skipped" | "no-template";

const RENAME_TARGETS: RenameTarget[] = [
	{ file: "package.json", mode: "package-name" },
	{ file: "cloudflare.config.ts", mode: "project-name-constant" },
];

/** The gitignored files a checkout needs, each copied from its `<file>.example`. */
export const ENV_FILES = [".env", ...ENVIRONMENTS.map(secretsFile)];

const DEPLOYED_MODES = ["staging", "production"];

const NEXT_STEPS = [
	"Fill DB credentials in .dev.vars{,.staging,.production}",
	"  Get from https://console.neon.tech (DATABASE_HOST/USERNAME/PASSWORD).",
	"  pnpm dev and every build name the ones still empty.",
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

/**
 * Sets the one constant every Worker name is built from. Replacing the old name wherever it
 * occurs would also hit a new name that contains it, again on every run.
 */
function renameConstant(file: string, name: string): RenameResult {
	const content = fs.readFileSync(file, "utf-8");
	const declaration = /^const projectName = ".*";$/m;
	if (!declaration.test(content)) return "missing";
	const replaced = content.replace(declaration, `const projectName = "${name}";`);
	if (replaced === content) return "skipped";
	fs.writeFileSync(file, replaced, "utf-8");
	return "renamed";
}

function applyRename(target: RenameTarget, name: string): RenameResult {
	const file = path.join(ROOT, target.file);
	if (!fs.existsSync(file)) return "missing";
	return target.mode === "package-name"
		? renamePackageJson(file, name)
		: renameConstant(file, name);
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
 * Copies a file's example to the file, unless it is already there.
 *
 * Never overwriting is what makes the whole script re-runnable: by the second
 * run the targets hold real credentials, and a bootstrap step that clobbers
 * them is worse than one that was never run.
 */
export function fanoutEnv(target: string, root: string = ROOT): FanoutResult {
	const targetPath = path.join(root, target);
	const templatePath = `${targetPath}.example`;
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
	for (const target of RENAME_TARGETS) {
		const result = applyRename(target, name);
		console.log(`      ${symbolFor(result)} ${target.file} (${result})`);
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
	for (const file of ENV_FILES) {
		const result = fanoutEnv(file);
		const detail = result === "copied" ? `from ${file}.example` : result;
		console.log(`      ${symbolFor(result)} ${file} (${detail})`);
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

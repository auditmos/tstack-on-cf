/**
 * The file that holds each environment's secrets on a developer's machine, and
 * the check that it is complete. Reports names, never a value.
 *
 *   pnpm check:secrets            every environment
 *   pnpm check:secrets staging    only the ones named
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import cloudflareConfig from "../cloudflare.config";

/** Every environment. Each one's name is also the `--mode` that selects it. */
export const ENVIRONMENTS = ["dev", "staging", "production"] as const;

type Environment = (typeof ENVIRONMENTS)[number];

/** Never committed; the example it is copied from is, as `<file>.example`. */
export function secretsFile(environment: Environment): string {
	return environment === "dev" ? ".dev.vars" : `.dev.vars.${environment}`;
}

/** What is wrong with the secrets in the file at `path`, for the Worker `mode` selects. */
export function secretProblems(path: string, mode: string): string[] {
	const values = parseEnv(readFileSync(path, "utf8"));
	const { env } = cloudflareConfig({ mode, isPreview: false }).worker;
	const secrets = Object.entries(env).flatMap(([name, { type }]) =>
		type === "secret" ? name : [],
	);
	const problems = {
		missing: secrets.filter((name) => values[name] === undefined),
		empty: secrets.filter((name) => values[name]?.trim() === ""),
		// Uploaded with the rest, it would override the value the config gives it.
		"not a secret in cloudflare.config.ts": Object.keys(values).filter(
			(name) => !secrets.includes(name),
		),
	};
	return Object.entries(problems).flatMap(([problem, names]) =>
		names.length > 0 ? `${problem}: ${names.join(", ")}` : [],
	);
}

/** {@link secretProblems} of an environment's own file, which has to exist. */
export function checkSecretsFile(environment: Environment, root: string): string[] {
	const file = secretsFile(environment);
	const path = join(root, file);
	return existsSync(path)
		? secretProblems(path, environment)
		: [`not found, copy it from ${file}.example`];
}

function main(args: string[]): void {
	const unknown = args.filter((arg) => !ENVIRONMENTS.some((environment) => environment === arg));
	if (unknown.length > 0) {
		console.error(`✗ Unknown environment ${unknown.join(", ")}. Use ${ENVIRONMENTS.join(", ")}.`);
		process.exit(1);
	}

	const chosen = ENVIRONMENTS.filter((name) => args.length === 0 || args.includes(name));
	for (const environment of chosen) {
		const problems = checkSecretsFile(environment, process.cwd());
		console.log(`${problems.length === 0 ? "✓" : "✗"} ${secretsFile(environment)}`);
		for (const problem of problems) console.log(`    ${problem}`);
		if (problems.length > 0) process.exitCode = 1;
	}
}

// Only when run as a command: vite.config.ts and the tests import this file.
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));

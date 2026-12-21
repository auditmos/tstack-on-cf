/**
 * The file that holds each environment's secrets on a developer's machine, and
 * the check that it is complete. Reports names, never a value.
 */

import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import cloudflareConfig from "../cloudflare.config.ts";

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

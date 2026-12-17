import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { INVALID_DATABASE_SETTINGS } from "../src/db/connection-string";
import {
	HOSTS_WITHOUT_CONNECTION,
	holdsTestCredential,
	SETTINGS_WITHOUT_VALUE,
	TEST_PASSWORD,
	TEST_USERNAME,
} from "../src/db/database-settings.fixture";

const ROOT = resolve(import.meta.dirname, "..");
const TSX = resolve(ROOT, "node_modules/.bin/tsx");

/**
 * `pnpm db:seed:*` without dotenvx: the script under tsx, with these settings
 * and nothing from a `.vars` file. Async with a kill timeout, so a hung child
 * fails the test instead of stalling the suite. Resolves with its exit code
 * and everything it printed.
 */
function runSeed(
	settings: Record<string, string | undefined>,
): Promise<{ code: number; output: string }> {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const name of ["DATABASE_HOST", "DATABASE_USERNAME", "DATABASE_PASSWORD"]) delete env[name];
	for (const [name, value] of Object.entries(settings)) if (value !== undefined) env[name] = value;
	return new Promise((done) => {
		execFile(
			TSX,
			["scripts/seed.ts"],
			{ cwd: ROOT, env, timeout: 20_000, killSignal: "SIGKILL" },
			(error, stdout, stderr) => {
				done({ code: error ? Number(error.code ?? 1) : 0, output: `${stdout}\n${stderr}` });
			},
		);
	});
}

// #51, round 2: the seed script opens its connection the way getDb() does, so
// a host neon() rejects prints the fixed message, never the driver's, which
// holds the whole string. No database is reached: none of these connects.
describe("scripts/seed.ts with settings no connection can be opened to", () => {
	it.concurrent.each(HOSTS_WITHOUT_CONNECTION)(
		"fails with the fixed message, holding no credential, for a host with $kind",
		async ({ host }) => {
			const { code, output } = await runSeed({
				DATABASE_HOST: host,
				DATABASE_USERNAME: TEST_USERNAME,
				DATABASE_PASSWORD: TEST_PASSWORD,
			});

			expect(code).toBe(1);
			expect(output).toContain(INVALID_DATABASE_SETTINGS);
			expect(holdsTestCredential(output)).toBe(false);
		},
		30_000,
	);

	// Unset or empty: the script's own check stops it before any connection.
	it.concurrent.each(SETTINGS_WITHOUT_VALUE)(
		"fails without printing a credential for $label",
		async ({ settings }) => {
			const { code, output } = await runSeed({
				DATABASE_HOST: settings.host ?? undefined,
				DATABASE_USERNAME: settings.username ?? undefined,
				DATABASE_PASSWORD: settings.password ?? undefined,
			});

			expect(code).toBe(1);
			expect(holdsTestCredential(output)).toBe(false);
		},
		30_000,
	);
});

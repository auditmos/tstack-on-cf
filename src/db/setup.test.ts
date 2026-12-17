import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import { AppError, InvariantError } from "@/core/errors";
import { INVALID_DATABASE_SETTINGS } from "./connection-string";
import {
	HOSTS_WITHOUT_CONNECTION,
	holdsTestCredential,
	SETTINGS_WITHOUT_VALUE,
	TEST_PASSWORD,
	TEST_USERNAME,
} from "./database-settings.fixture";
import { getDb } from "./setup";

describe("src/db/setup.ts db singleton", () => {
	it("has an intent comment marking it isolate-scoped", () => {
		const src = readFileSync(resolve(__dirname, "setup.ts"), "utf8");
		const lines = src.split("\n");
		const dbIdx = lines.findIndex((l) => /^\s*let\s+db\b/.test(l));
		expect(dbIdx).toBeGreaterThan(-1);
		const preceding = lines.slice(Math.max(0, dbIdx - 3), dbIdx).join("\n");
		expect(preceding).toMatch(/isolate/i);
	});
});

describe("getDb", () => {
	// Calling it first is a wiring mistake in the Worker entry, not a request
	// failure — so it must not be an AppError, whose message the API sends to
	// the client.
	it("throws an InvariantError when called before initDatabase", () => {
		let thrown: unknown;
		try {
			getDb();
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(InvariantError);
		expect(thrown).not.toBeInstanceOf(AppError);
		expect((thrown as Error).name).toBe("InvariantError");
		expect((thrown as Error).message).toMatch(/initDatabase/);
	});
});

const HOST = "db.test.invalid/testdb?sslmode=require";

/**
 * `db` is module state: each test gets a module no earlier `initDatabase` has
 * touched, and the error classes of that same module graph.
 */
async function freshSetup(): Promise<
	typeof import("./setup") & Pick<typeof import("@/core/errors"), "InvariantError">
> {
	vi.resetModules();
	const [setup, errors] = await Promise.all([import("./setup"), import("@/core/errors")]);
	return { ...setup, InvariantError: errors.InvariantError };
}

describe("initDatabase with settings that make no connection", () => {
	const INVALID = [
		{ label: "an empty host", host: "", username: "neondb_owner", password: "p/w#s3cr3t-123" },
		{ label: "host bad host/db", host: "bad host/db", username: "neondb_owner", password: "pw1" },
		{ label: "an empty username", host: HOST, username: "", password: "p/w#s3cr3t-123" },
		{ label: "an empty password", host: HOST, username: "neondb_owner", password: "" },
		{
			label: "a lone surrogate",
			host: HOST,
			username: "neondb_owner",
			password: "\uD800-secret123",
		},
		// A valid URL that neon() still rejects, with its whole string in the message.
		{
			label: "a host neon() rejects",
			host: "db%zz.test.invalid/testdb",
			username: "neondb_owner",
			password: "p/w#1",
		},
	];

	it.each(INVALID)(
		"does not throw for $label; getDb throws the fixed InvariantError",
		async (settings) => {
			const { initDatabase, getDb, InvariantError: FreshInvariantError } = await freshSetup();

			expect(() => initDatabase(settings)).not.toThrow();
			let thrown: unknown;
			try {
				getDb();
			} catch (error) {
				thrown = error;
			}

			expect(thrown).toBeInstanceOf(FreshInvariantError);
			const error = thrown as InvariantError;
			expect(error.message).toBe(INVALID_DATABASE_SETTINGS);
			expect(error.cause).toBeUndefined();
			const text = `${error.message}\n${error.stack ?? ""}`;
			for (const value of [settings.username, settings.password].filter((v) => v !== "")) {
				expect(text).not.toContain(value);
				expect(text).not.toContain(encodeURIComponent(value.replace(/[\uD800-\uDFFF]/g, "")));
			}
		},
	);

	// #51, round 2: every kind of host no connection can be opened to, whether
	// `new URL` or only neon() rejects it.
	it.each(HOSTS_WITHOUT_CONNECTION)(
		"getDb throws the fixed InvariantError, holding no credential, for a host with $kind",
		async ({ host }) => {
			const { initDatabase, getDb, InvariantError: FreshInvariantError } = await freshSetup();

			initDatabase({ host, username: TEST_USERNAME, password: TEST_PASSWORD });
			let thrown: unknown;
			try {
				getDb();
			} catch (error) {
				thrown = error;
			}

			expect(thrown).toBeInstanceOf(FreshInvariantError);
			const error = thrown as InvariantError;
			expect(error.message).toBe(INVALID_DATABASE_SETTINGS);
			expect(error.cause).toBeUndefined();
			expect(holdsTestCredential(`${error.message}\n${error.stack ?? ""}`)).toBe(false);
		},
	);

	// #51, round 2: a secret never set is `undefined` at runtime, not "".
	it.each(SETTINGS_WITHOUT_VALUE)(
		"does not throw for $label; getDb throws the fixed InvariantError",
		async ({ settings }) => {
			const { initDatabase, getDb, InvariantError: FreshInvariantError } = await freshSetup();

			expect(() => initDatabase(settings)).not.toThrow();
			let thrown: unknown;
			try {
				getDb();
			} catch (error) {
				thrown = error;
			}

			expect(thrown).toBeInstanceOf(FreshInvariantError);
			expect((thrown as InvariantError).message).toBe(INVALID_DATABASE_SETTINGS);
		},
	);
});

describe("initDatabase with valid settings", () => {
	it("connects with a password a URL would otherwise misread", async () => {
		const { initDatabase, getDb } = await freshSetup();

		initDatabase({ host: HOST, username: "neondb_owner", password: "p/w#s3cr3t-123" });

		expect(() => getDb()).not.toThrow();
	});

	it("builds the connection once per isolate, whatever later requests pass", async () => {
		const { initDatabase, getDb } = await freshSetup();

		initDatabase({ host: HOST, username: "neondb_owner", password: "npg_Secret123" });
		const first = getDb();
		initDatabase({ host: "", username: "", password: "" });

		expect(getDb()).toBe(first);
	});
});

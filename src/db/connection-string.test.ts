import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { neon } from "@neondatabase/serverless";
import { vi } from "vitest";
import { InvariantError } from "@/core/errors";
import { connectDatabase, connectionString } from "./connection-string";
import {
	HOSTS_WITHOUT_CONNECTION,
	holdsTestCredential,
	SETTINGS_WITHOUT_VALUE,
	TEST_PASSWORD,
	TEST_USERNAME,
} from "./database-settings.fixture";

const ROOT = resolve(import.meta.dirname, "../..");

/** Every place that connects to the database, by path from the repository root. */
const BUILDERS = [
	"src/db/setup.ts",
	"scripts/seed.ts",
	"drizzle-dev.config.ts",
	"drizzle-staging.config.ts",
	"drizzle-production.config.ts",
];

/**
 * Why `source` does not leave the connection to `connectionString` or
 * `connectDatabase`, or undefined. Any `://` means it writes a URL itself, the
 * only way to put a credential in one; a `neon(` of its own would pass the
 * driver's message, which holds the whole string, on.
 */
function ownConnectionString(source: string): string | undefined {
	if (source.includes("://")) return "writes a URL of its own";
	if (/\bneon\(/.test(source)) return "opens neon() itself";
	if (!/\b(connectionString|connectDatabase)\(/.test(source)) {
		return "calls neither connectionString nor connectDatabase";
	}
	if (!/from "(?:\.{1,2}\/)+(?:src\/db\/)?connection-string"/.test(source)) {
		return "does not import from src/db/connection-string";
	}
	return undefined;
}

const HOST = "db.test.invalid/testdb?sslmode=require";
const USERNAME = "neondb_owner";
const PASSWORD = "npg_Secret123";

const INVALID_SETTINGS =
	"Invalid database settings: DATABASE_HOST, DATABASE_USERNAME and DATABASE_PASSWORD do not make a valid connection string.";

/** A stored credential in each form a URL would otherwise give a meaning of its own. */
const VALUES = [
	{ form: "plain", value: "npg_Secret123" },
	{ form: "slash, hash", value: "p/w#s3cr3t-123" },
	{ form: "question mark", value: "p?w-secret123" },
	{ form: "percent", value: "p%w-secret123" },
	{ form: "percent sequence", value: "p%41w-secret123" },
	{ form: "backslash", value: "p\\w-secret123" },
	{ form: "at, colon", value: "p@w:secret123" },
	{ form: "space", value: "p w secret123" },
	{ form: "tab", value: "p\tw-secret123" },
	{ form: "non-ASCII", value: "pł-secret123" },
];

const POSITIONS = ["username", "password"] as const;

const CASES = VALUES.flatMap(({ form, value }) =>
	POSITIONS.map((position) => ({
		form,
		position,
		value,
		settings: { host: HOST, username: USERNAME, password: PASSWORD, [position]: value },
	})),
);

function thrownBy(fn: () => unknown): unknown {
	try {
		fn();
	} catch (error) {
		return error;
	}
	return undefined;
}

describe("connectionString", () => {
	it.each(CASES)("gives a $form value back as the $position", ({ position, value, settings }) => {
		const url = new URL(connectionString(settings));

		expect(decodeURIComponent(url[position])).toBe(value);
		expect(url.protocol).toBe("postgres:");
		expect(url.host).toBe("db.test.invalid");
		expect(url.pathname).toBe("/testdb");
		expect(url.search).toBe("?sslmode=require");
	});

	it.each(CASES)("builds a string neon() accepts with a $form $position", ({ settings }) => {
		expect(() => neon(connectionString(settings))).not.toThrow();
	});

	it("builds the same string as before for credentials without special characters", () => {
		const settings = { host: HOST, username: USERNAME, password: PASSWORD };

		expect(connectionString(settings)).toBe(
			"postgres://neondb_owner:npg_Secret123@db.test.invalid/testdb?sslmode=require",
		);
		expect(connectionString(settings, "postgresql")).toBe(
			"postgresql://neondb_owner:npg_Secret123@db.test.invalid/testdb?sslmode=require",
		);
	});

	it("appends the host as it is", () => {
		const host = "ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

		expect(connectionString({ host, username: USERNAME, password: PASSWORD })).toBe(
			`postgres://neondb_owner:npg_Secret123@${host}`,
		);
	});

	const INVALID = [
		{ label: "an empty host", host: "", username: USERNAME, password: "p/w#s3cr3t-123" },
		{ label: "a host with a space", host: "bad host/db", username: USERNAME, password: PASSWORD },
		{ label: "an empty username", host: HOST, username: "", password: "p/w#s3cr3t-123" },
		{ label: "an empty password", host: HOST, username: USERNAME, password: "" },
		{
			label: "a lone surrogate in the password",
			host: HOST,
			username: USERNAME,
			password: "\uD800-secret123",
		},
		{
			label: "a lone surrogate in the username",
			host: HOST,
			username: "\uDC00-user123",
			password: PASSWORD,
		},
	];

	it.each(BUILDERS)("is the only way %s builds the string", (path) => {
		expect(ownConnectionString(readFileSync(resolve(ROOT, path), "utf8"))).toBeUndefined();
	});

	// The check itself, against each way a file could still build the string.
	const IMPORT = 'import { connectionString } from "../src/db/connection-string";\n';
	// Each line is source code the check reads: `\${` keeps it from interpolating.
	it.each([
		["a template, postgres://", `const url = \`postgres://\${username}:\${password}@\${host}\`;`],
		["a template, postgresql://", `url: \`postgresql://\${username}:\${password}@\${host}\`,`],
		[
			"its own encoding",
			`\`postgres://\${encodeURIComponent(username)}:\${encodeURIComponent(password)}@\${host}\``,
		],
		["concatenation", 'const url = "postgres://" + username + ":" + password + "@" + host;'],
		["a scheme variable", `const url = \`\${scheme}://\${username}:\${password}@\${host}\`;`],
		["the URL API", 'const url = new URL("postgres://" + host); url.password = password;'],
	])("rejects a file that builds it with %s", (_label, line) => {
		expect(ownConnectionString(`${IMPORT}${line}\nconnectionString(settings);\n`)).toBeDefined();
	});

	it("rejects a file that never calls connectionString", () => {
		expect(ownConnectionString(`${IMPORT}drizzle(process.env.DATABASE_URL);\n`)).toBeDefined();
	});

	it("rejects a file that opens neon() on the built string itself", () => {
		expect(
			ownConnectionString(`${IMPORT}const db = drizzle(neon(connectionString(settings)));\n`),
		).toBe("opens neon() itself");
	});

	it("accepts a file that connects through connectDatabase", () => {
		const source = 'import { connectDatabase } from "../src/db/connection-string";\n';
		expect(ownConnectionString(`${source}const db = connectDatabase(settings);\n`)).toBeUndefined();
	});

	it.each(["drizzle-dev", "drizzle-staging", "drizzle-production"])(
		"%s.config.ts connects with the encoded string",
		async (name) => {
			vi.stubEnv("DATABASE_HOST", HOST);
			vi.stubEnv("DATABASE_USERNAME", "p@w:secret123");
			vi.stubEnv("DATABASE_PASSWORD", "p/w#s3cr3t-123");
			try {
				vi.resetModules();
				const { default: config } = (await import(resolve(ROOT, `${name}.config.ts`))) as {
					default: { dbCredentials: { url: string } };
				};

				expect(config.dbCredentials.url).toBe(
					connectionString(
						{ host: HOST, username: "p@w:secret123", password: "p/w#s3cr3t-123" },
						"postgresql",
					),
				);
			} finally {
				vi.unstubAllEnvs();
			}
		},
	);

	it.each(INVALID)(
		"throws an InvariantError with a fixed message and no value for $label",
		({ host, username, password }) => {
			const thrown = thrownBy(() => connectionString({ host, username, password }));

			expect(thrown).toBeInstanceOf(InvariantError);
			const error = thrown as InvariantError;
			expect(error.message).toBe(INVALID_SETTINGS);
			expect(error.cause).toBeUndefined();
			expect(Object.hasOwn(error, "cause")).toBe(false);
			const text = `${error.message}\n${error.stack ?? ""}`;
			for (const value of [username, password].filter((v) => v !== "")) {
				expect(text).not.toContain(value);
				expect(text).not.toContain(value.slice(1));
			}
		},
	);
});

// #51, round 2: the Worker and the seed script open the connection through
// this one function, so a string neon() rejects never reaches a log as its
// message, which holds the whole string.
describe("connectDatabase", () => {
	it("opens a connection for credentials a URL would otherwise misread", () => {
		expect(() =>
			connectDatabase({ host: HOST, username: TEST_USERNAME, password: TEST_PASSWORD }),
		).not.toThrow();
	});

	it.each(HOSTS_WITHOUT_CONNECTION)(
		"throws the fixed InvariantError, holding no credential, for a host with $kind",
		({ host }) => {
			const thrown = thrownBy(() =>
				connectDatabase({ host, username: TEST_USERNAME, password: TEST_PASSWORD }),
			);

			expect(thrown).toBeInstanceOf(InvariantError);
			const error = thrown as InvariantError;
			expect(error.message).toBe(INVALID_SETTINGS);
			expect(error.cause).toBeUndefined();
			expect(holdsTestCredential(`${error.message}\n${error.stack ?? ""}`)).toBe(false);
		},
	);

	it.each(SETTINGS_WITHOUT_VALUE)("throws the fixed InvariantError for $label", ({ settings }) => {
		const thrown = thrownBy(() => connectDatabase(settings));

		expect(thrown).toBeInstanceOf(InvariantError);
		expect((thrown as InvariantError).message).toBe(INVALID_SETTINGS);
	});
});

// neon() 1.2 checks the string only when the first query runs, and its message
// then holds the password: the host is refused here, whatever the driver does.
describe("connectionString with a host no connection can be opened to", () => {
	it.each(HOSTS_WITHOUT_CONNECTION)("throws the fixed InvariantError for $kind", ({ host }) => {
		const thrown = thrownBy(() =>
			connectionString({ host, username: TEST_USERNAME, password: TEST_PASSWORD }),
		);

		expect(thrown).toBeInstanceOf(InvariantError);
		expect((thrown as InvariantError).message).toBe(INVALID_SETTINGS);
		expect((thrown as InvariantError).cause).toBeUndefined();
	});

	it.each(["127.0.0.1:5432/db", "[::1]/db", "my_db.internal/db", "żółw.pl/db"])(
		"still takes %s",
		(host) => {
			expect(connectionString({ host, username: "user", password: "pw" }, "postgresql")).toBe(
				`postgresql://user:pw@${host}`,
			);
		},
	);
});

// #51, round 2: a secret never set is `undefined` at runtime, not "".
describe("connectionString with a setting that has no value", () => {
	it.each(SETTINGS_WITHOUT_VALUE)("throws the fixed InvariantError for $label", ({ settings }) => {
		const thrown = thrownBy(() => connectionString(settings));

		expect(thrown).toBeInstanceOf(InvariantError);
		expect((thrown as InvariantError).message).toBe(INVALID_SETTINGS);
		expect((thrown as InvariantError).cause).toBeUndefined();
	});
});

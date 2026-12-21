import { NeonDbError } from "@neondatabase/serverless";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { vi } from "vitest";
import { SECRET_NAMES } from "@/core/unhandled-error";

/** What the database call rejects with; each test sets its own. */
const failure = vi.hoisted(() => ({ error: new Error("connect ENETUNREACH") as unknown }));

vi.mock("@/db/setup", () => ({
	getDb: () => ({
		execute: () => Promise.reject(failure.error),
	}),
}));

import { checkDatabase } from "./queries";

const ENV: Env = {
	CLOUDFLARE_ENV: "dev",
	SERVICE_NAME: "test",
	DATABASE_HOST: "db.test.invalid/testdb?sslmode=require",
	DATABASE_USERNAME: "neondb_owner",
	DATABASE_PASSWORD: "npg_Secret123",
};

/**
 * Runs the check against `error` and returns the `error` of the one line it
 * logged, parsed; fails unless it answered "disconnected" and logged exactly one
 * `health_check_failed` line for the database, as one string.
 */
async function loggedError(error: unknown, env: Env = ENV): Promise<Record<string, unknown>> {
	failure.error = error;
	const spy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await checkDatabase(env)).toBe("disconnected");
		expect(spy).toHaveBeenCalledTimes(1);
		const args = spy.mock.calls[0] ?? [];
		expect(args).toHaveLength(1);
		expect(typeof args[0]).toBe("string");
		const line = JSON.parse(args[0] as string) as Record<string, unknown>;
		expect(Object.keys(line)).toEqual(["message", "check", "error"]);
		expect(line).toMatchObject({ message: "health_check_failed", check: "database" });
		return line.error as Record<string, unknown>;
	} finally {
		spy.mockRestore();
	}
}

// #51, round 2: whatever the driver rejects with, the check answers
// "disconnected" with one line, its error described as logUnhandledError describes it.
describe("checkDatabase with any value in any position", () => {
	const revoked = (): unknown => {
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		return proxy;
	};
	const FORMS = [
		{ label: "undefined", make: (): unknown => undefined, text: "undefined" },
		{ label: "null", make: (): unknown => null, text: "null" },
		{ label: "a number", make: (): unknown => 42, text: "42" },
		{ label: "a symbol", make: (): unknown => Symbol("s"), text: "Symbol(s)" },
		{ label: "a plain object", make: (): unknown => ({ code: 1 }), text: "[object Object]" },
		{
			label: "an object without a prototype",
			make: (): unknown => Object.create(null),
			text: "[object Object]",
		},
		{
			label: "an object whose toString throws",
			make: (): unknown => ({
				toString: () => {
					throw new TypeError("no string");
				},
			}),
			text: "[object Object]",
		},
		{ label: "a revoked proxy", make: revoked, text: "[unprintable]" },
		{
			label: "an array holding the password",
			make: (): unknown => ["auth npg_Secret123"],
			text: "auth [redacted]",
		},
	];

	it.each(FORMS)("logs $label thrown as a NonError of its text", async ({ make, text }) => {
		expect(await loggedError(make())).toEqual({ name: "NonError", message: text });
	});

	it.each(FORMS)("logs an Error whose message is $label as that text", async ({ make, text }) => {
		const error = await loggedError(Object.assign(new Error("orig"), { message: make() }));

		expect(error).toMatchObject({ name: "Error", message: text });
	});

	it("logs an Error whose message read throws as undefined", async () => {
		const error = new Error("orig");
		Object.defineProperty(error, "message", {
			get: () => {
				throw new TypeError("unreadable");
			},
		});

		expect(await loggedError(error)).toMatchObject({ name: "Error", message: "undefined" });
	});
});

describe("checkDatabase", () => {
	it("logs one health_check_failed line for the database when the db call throws", async () => {
		expect(await loggedError(new Error("connect ENETUNREACH"))).toEqual({
			name: "Error",
			message: "connect ENETUNREACH",
			stack: expect.stringContaining("connect ENETUNREACH"),
		});
	});

	// #44, point 6, as amended on 2026-12-17: the line's error is the record's,
	// the driver's reason and SQLSTATE in its cause.
	it("logs the cause, a secret redacted in the message and in the cause's message", async () => {
		const cause = Object.assign(
			new NeonDbError("password npg_Secret123 rejected for neondb_owner"),
			{ code: "28P01" },
		);
		const error = await loggedError(new Error("connect as npg_Secret123 failed", { cause }));

		expect(error).toEqual({
			name: "Error",
			message: "connect as [redacted] failed",
			stack: expect.stringContaining("connect as [redacted] failed"),
			cause: {
				name: "NeonDbError",
				message: "password [redacted] rejected for [redacted]",
				code: "28P01",
			},
		});
		expect(JSON.stringify(error)).not.toMatch(/npg_Secret123|neondb_owner/);
	});

	it("redacts the password raw and encoded in one message", async () => {
		const env = { ...ENV, DATABASE_PASSWORD: "p/w#s3cr3t-123" };
		const error = await loggedError(
			new Error("auth p/w#s3cr3t-123 failed for postgres://u:p%2Fw%23s3cr3t-123@db"),
			env,
		);

		expect(error.message).toBe("auth [redacted] failed for postgres://u:[redacted]@db");
	});

	it("logs a failed query's SQL without its parameters", async () => {
		const error = await loggedError(
			new DrizzleQueryError("select 1 where a = $1", ["ada@example.com"]),
		);

		expect(error.message).toBe("Failed query: select 1 where a = $1\nparams: [redacted]");
		expect(JSON.stringify(error)).not.toContain("ada@example.com");
	});

	it("redacts an overlapping username and password whole, leaving no tail", async () => {
		const env = {
			...ENV,
			DATABASE_USERNAME: "abcdefgh12345678",
			DATABASE_PASSWORD: "12345678ijklmnop",
		};
		const error = await loggedError(new Error("auth abcdefgh12345678ijklmnop"), env);

		expect(error.message).toBe("auth [redacted]");
	});

	// Every secret, raw and encoded, at the 8-character bound on the stored value,
	// thrown as an Error and as a bare value.
	const cases = SECRET_NAMES.flatMap((name) =>
		[
			{ name, value: "p/w#1234", redacted: true },
			{ name, value: "p/w#123", redacted: false },
		].flatMap((c) =>
			[
				{ ...c, form: "raw", text: c.value },
				{ ...c, form: "encoded", text: encodeURIComponent(c.value) },
			].flatMap((f) => [
				{ ...f, thrown: "an Error", make: (m: string): unknown => new Error(m) },
				{ ...f, thrown: "a string", make: (m: string): unknown => m },
			]),
		),
	);

	it.each(cases)(
		"$name $value, $form, in $thrown: redacted $redacted",
		async ({ name, value, text, redacted, make }) => {
			const error = await loggedError(make(`failed with ${text}.`), { ...ENV, [name]: value });

			expect(error.message).toBe(`failed with ${redacted ? "[redacted]" : text}.`);
		},
	);
});

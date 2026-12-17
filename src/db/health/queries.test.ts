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
	DATABASE_HOST: "db.test.invalid/testdb?sslmode=require",
	DATABASE_USERNAME: "neondb_owner",
	DATABASE_PASSWORD: "npg_Secret123",
};

/** Runs the check against `error` and returns the one line it logged, parsed. */
async function loggedLine(error: unknown, env: Env = ENV): Promise<Record<string, unknown>> {
	failure.error = error;
	const spy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await checkDatabase(env)).toBe("disconnected");
		expect(spy).toHaveBeenCalledTimes(1);
		const arg = spy.mock.calls[0]?.[0];
		expect(typeof arg).toBe("string");
		return JSON.parse(arg as string) as Record<string, unknown>;
	} finally {
		spy.mockRestore();
	}
}

// #51, round 2: whatever the driver rejects with, the check answers
// "disconnected" with one line, its text found as logUnhandledError finds it.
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

	it.each(FORMS)("logs $label thrown as its text", async ({ make, text }) => {
		const line = await loggedLine(make());

		expect(line).toEqual({ message: "db health check failed", error: text });
	});

	it.each(FORMS)("logs an Error whose message is $label as that text", async ({ make, text }) => {
		const line = await loggedLine(Object.assign(new Error("orig"), { message: make() }));

		expect(line).toEqual({ message: "db health check failed", error: text });
	});

	it("logs an Error whose message read throws as undefined", async () => {
		const error = new Error("orig");
		Object.defineProperty(error, "message", {
			get: () => {
				throw new TypeError("unreadable");
			},
		});

		expect(await loggedLine(error)).toEqual({
			message: "db health check failed",
			error: "undefined",
		});
	});
});

describe("checkDatabase", () => {
	it("logs structured error JSON when the db call throws", async () => {
		const line = await loggedLine(new Error("connect ENETUNREACH"));

		expect(line).toEqual({ message: "db health check failed", error: "connect ENETUNREACH" });
	});

	it("redacts the password raw and encoded in one message", async () => {
		const env = { ...ENV, DATABASE_PASSWORD: "p/w#s3cr3t-123" };
		const line = await loggedLine(
			new Error("auth p/w#s3cr3t-123 failed for postgres://u:p%2Fw%23s3cr3t-123@db"),
			env,
		);

		expect(line.error).toBe("auth [redacted] failed for postgres://u:[redacted]@db");
	});

	it("logs a failed query's SQL without its parameters", async () => {
		const line = await loggedLine(
			new DrizzleQueryError("select 1 where a = $1", ["ada@example.com"]),
		);

		expect(line.error).toBe("Failed query: select 1 where a = $1\nparams: [redacted]");
	});

	it("redacts an overlapping username and password whole, leaving no tail", async () => {
		const env = {
			...ENV,
			DATABASE_USERNAME: "abcdefgh12345678",
			DATABASE_PASSWORD: "12345678ijklmnop",
		};
		const line = await loggedLine(new Error("auth abcdefgh12345678ijklmnop"), env);

		expect(line.error).toBe("auth [redacted]");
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
			const line = await loggedLine(make(`failed with ${text}.`), { ...ENV, [name]: value });

			expect(line.error).toBe(`failed with ${redacted ? "[redacted]" : text}.`);
		},
	);
});

import { NeonDbError } from "@neondatabase/serverless";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { vi } from "vitest";
import { logUnhandledError } from "./unhandled-error";

// #44, point 6, as amended on 2026-12-17: Drizzle's own message holds only the
// SQL, so the database's reason and its SQLSTATE are logged from `error.cause`.

const CONTEXT = { requestId: "r1", method: "GET", route: "/api/clients/:id" };
const PASSWORD = "p/w#s3cr3t-123";
const ENV = { DATABASE_PASSWORD: PASSWORD };
const EMAIL = "ada@example.com";

/** The record's `error`, logged with {@link PASSWORD} in the env; neither it nor {@link EMAIL} appears in any form. */
function loggedError(error: unknown): Record<string, unknown> {
	const spy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		logUnhandledError(error, CONTEXT, ENV);
		expect(spy).toHaveBeenCalledTimes(1);
		const raw = spy.mock.calls[0]?.[0] as string;
		for (const leak of [PASSWORD, encodeURIComponent(PASSWORD), EMAIL]) {
			expect(raw).not.toContain(leak);
		}
		return (JSON.parse(raw) as { error: Record<string, unknown> }).error;
	} finally {
		spy.mockRestore();
	}
}

/** The record's `error.cause`. */
function loggedCause(error: unknown): unknown {
	return loggedError(error).cause;
}

/** What the Neon driver rejects with: the Postgres reason as the message, its SQLSTATE in `code`. */
function neonError(message: string, code: unknown): NeonDbError {
	return Object.assign(new NeonDbError(message), { code });
}

function causedBy(cause: unknown): Error {
	return new Error("outer", { cause });
}

class UnnamedError extends Error {}

function revokedProxy(): object {
	const { proxy, revoke } = Proxy.revocable({}, {});
	revoke();
	return proxy;
}

describe("logUnhandledError error.cause", () => {
	it("keeps a failed query's database reason and SQLSTATE, its parameters redacted", () => {
		const reason = 'password authentication failed for user "neondb_owner"';
		const error = new DrizzleQueryError(
			"select * from clients where email = $1",
			[EMAIL],
			neonError(reason, "28P01"),
		);

		expect(loggedError(error)).toEqual({
			name: "DrizzleQueryError",
			message: "Failed query: select * from clients where email = $1\nparams: [redacted]",
			stack: expect.stringContaining("params: [redacted]"),
			cause: { name: "NeonDbError", message: reason, code: "28P01" },
		});
	});

	it("redacts a secret in the cause's name and message, raw and percent-encoded", () => {
		const cause = Object.assign(
			new Error(`auth ${PASSWORD} for postgres://u:${encodeURIComponent(PASSWORD)}@db`),
			{ name: `PgError ${PASSWORD}` },
		);

		expect(loggedCause(causedBy(cause))).toEqual({
			name: "PgError [redacted]",
			message: "auth [redacted] for postgres://u:[redacted]@db",
		});
	});

	it("redacts a failed query's parameters in the cause's message, the SQL kept", () => {
		const cause = new DrizzleQueryError("select $1", [EMAIL]);

		expect(loggedCause(causedBy(cause))).toEqual({
			name: "DrizzleQueryError",
			message: "Failed query: select $1\nparams: [redacted]",
		});
	});

	it("logs the cause's code only when it is a string", () => {
		expect(loggedCause(causedBy(neonError("duplicate key", "23505")))).toEqual({
			name: "NeonDbError",
			message: "duplicate key",
			code: "23505",
		});
	});

	it("redacts a secret in the cause's code as in its message", () => {
		expect(loggedCause(causedBy(neonError("refused", `E_${PASSWORD}`)))).toEqual({
			name: "NeonDbError",
			message: "refused",
			code: "E_[redacted]",
		});
	});

	it.each([
		["a number", 23505],
		["null", null],
		["undefined", undefined],
		["an object", { sqlState: "23505" }],
	])("leaves out a code that is %s", (_label, code) => {
		expect(loggedCause(causedBy(neonError("duplicate key", code)))).toEqual({
			name: "NeonDbError",
			message: "duplicate key",
		});
	});

	it("leaves out a code whose read throws", () => {
		const cause = Object.defineProperty(new Error("m"), "code", {
			get: () => {
				throw new TypeError("unreadable");
			},
		});

		expect(loggedCause(causedBy(cause))).toEqual({ name: "Error", message: "m" });
	});

	it("goes one level deep: no stack, no cause of its own", () => {
		const cause = Object.assign(new Error("middle", { cause: new Error("inner") }), {
			code: "08006",
		});

		expect(loggedCause(causedBy(cause))).toEqual({
			name: "Error",
			message: "middle",
			code: "08006",
		});
	});

	it("logs an error that is its own cause once, one level deep", () => {
		const error = new Error("loop");
		error.cause = error;

		expect(loggedCause(error)).toEqual({ name: "Error", message: "loop" });
	});

	it("names the cause as it names the error: by its class when its name is the inherited Error", () => {
		expect(loggedCause(causedBy(new UnnamedError("m")))).toEqual({
			name: "UnnamedError",
			message: "m",
		});
	});

	it("logs a cause whose message read throws as undefined", () => {
		const cause = Object.defineProperty(new Error("m"), "message", {
			get: () => {
				throw new TypeError("unreadable");
			},
		});

		expect(loggedCause(causedBy(cause))).toEqual({ name: "Error", message: "undefined" });
	});

	it.each([
		{ label: "a string holding a secret", cause: `auth ${PASSWORD}`, message: "auth [redacted]" },
		{ label: "a plain object with a code", cause: { code: "28P01" }, message: "[object Object]" },
		{ label: "null", cause: null, message: "null" },
		{ label: "a revoked proxy", cause: revokedProxy(), message: "[unprintable]" },
	])("logs a cause that is $label as a NonError of its text", ({ cause, message }) => {
		expect(loggedCause(causedBy(cause))).toEqual({ name: "NonError", message });
	});

	it.each([
		{ label: "no cause", error: new Error("m") },
		{ label: "a cause set to undefined", error: new Error("m", { cause: undefined }) },
		{ label: "a failed query without a cause", error: new DrizzleQueryError("select 1", []) },
		{
			label: "a cause whose read throws",
			error: Object.defineProperty(new Error("m"), "cause", {
				get: () => {
					throw new TypeError("unreadable");
				},
			}),
		},
	])("leaves cause out for $label", ({ error }) => {
		expect(loggedError(error)).not.toHaveProperty("cause");
	});

	it("leaves cause out of a thrown value that is not an Error, whatever it holds", () => {
		expect(loggedError({ cause: new Error("inner") })).toEqual({
			name: "NonError",
			message: "[object Object]",
		});
	});
});

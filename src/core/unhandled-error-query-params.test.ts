import { DrizzleQueryError } from "drizzle-orm/errors";
import { vi } from "vitest";
import { logHealthCheckFailure, logUnhandledError } from "./unhandled-error";

/**
 * The query-parameter rule: no query parameter reaches a log line. A failed
 * Drizzle query's message is `Failed query: <SQL>\nparams: <values>`. In any
 * logged text holding `Failed query: ` followed by `\nparams: `, everything
 * after the first such `params: ` is `[redacted]`; the SQL stays. A stack keeps
 * its frames: each verbatim occurrence of the message loses only its own
 * parameters. A stack without the message verbatim loses everything after
 * `params: `.
 */
describe("logUnhandledError redacts every query parameter", () => {
	type LoggedError = { name: string; message: string; stack?: string };

	function logAndRead(error: unknown, env: Record<string, string> = {}): LoggedError {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			logUnhandledError(error, { requestId: "r1", method: "GET", route: "/api/clients/:id" }, env);
			expect(errorSpy, "exactly one record").toHaveBeenCalledTimes(1);
			return (JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as { error: LoggedError }).error;
		} finally {
			errorSpy.mockRestore();
		}
	}

	const FRAME_LIKE = "Failed query: select 1 where a = $1\nparams: a,b\n    at fake (x.ts:1:1)";

	/** Case, logged text, what the log holds. */
	const ROWS: [string, string, string][] = [
		[
			"a failed query",
			"Failed query: select 1 where a = $1\nparams: ada@example.com",
			"Failed query: select 1 where a = $1\nparams: [redacted]",
		],
		[
			"parameters that look like a stack frame",
			FRAME_LIKE,
			"Failed query: select 1 where a = $1\nparams: [redacted]",
		],
		[
			"a failed query after other text",
			"wrapped: Failed query: x\nparams: y",
			"wrapped: Failed query: x\nparams: [redacted]",
		],
		["no failed query", "no params: here", "no params: here"],
		["params with no failed query", "a\nparams: y", "a\nparams: y"],
		[
			"params only before the failed query",
			"a\nparams: y Failed query: x",
			"a\nparams: y Failed query: x",
		],
		[
			"a failed query without a params line",
			"Failed query: x params: y",
			"Failed query: x params: y",
		],
		["empty parameters", "Failed query: x\nparams: ", "Failed query: x\nparams: [redacted]"],
		[
			"params before and after",
			"a\nparams: 1 Failed query: x\nparams: 2",
			"a\nparams: 1 Failed query: x\nparams: [redacted]",
		],
		[
			"two failed queries",
			"Failed query: a\nparams: 1 Failed query: b\nparams: 2",
			"Failed query: a\nparams: [redacted]",
		],
		[
			"a second params line inside the parameters",
			"Failed query: x\nparams: 1\nparams: 2",
			"Failed query: x\nparams: [redacted]",
		],
		["a CRLF line break", "Failed query: x\r\nparams: y", "Failed query: x\r\nparams: [redacted]"],
		[
			"the whole text after a prefix",
			"Error: Failed query: x\nparams: y",
			"Error: Failed query: x\nparams: [redacted]",
		],
	];

	/** Every place a logged text comes from: what is thrown, and where its text lands. */
	const FIELDS: [string, (input: string) => unknown, (logged: LoggedError) => unknown][] = [
		["error.message", (input) => new Error(input), (e) => e.message],
		["error.name", (input) => Object.assign(new Error("x"), { name: input }), (e) => e.name],
		["error.stack", (input) => Object.assign(new Error("x"), { stack: input }), (e) => e.stack],
		["a thrown string", (input) => input, (e) => (e.name === "NonError" ? e.message : e)],
	];

	describe.each(FIELDS)("in %s", (_field, thrown, text) => {
		it.each(ROWS)("%s", (_case, input, expected) => {
			expect(text(logAndRead(thrown(input)))).toBe(expected);
		});
	});

	it("logs a DrizzleQueryError with its SQL and class name, never its parameters", () => {
		const sql = 'select "id" from "clients" where "email" = $1';
		const error = new DrizzleQueryError(sql, ["ada@example.com"], new Error("connection reset"));

		const logged = logAndRead(error);

		expect(logged.name).toBe("DrizzleQueryError");
		expect(logged.message).toBe(`Failed query: ${sql}\nparams: [redacted]`);
		expect(logged.stack).toMatch(/^Error: Failed query: .*\nparams: \[redacted\]\n {4}at /);
		expect(JSON.stringify(logged)).not.toContain("ada@example.com");
	});

	describe("a stack keeps its frames", () => {
		const FIRST_TWO: [string, string, string][] = [
			[
				"a failed query",
				"Failed query: select 1 where a = $1\nparams: ada@example.com",
				"ada@example.com",
			],
			["parameters that look like a stack frame", FRAME_LIKE, "a,b"],
		];

		it.each(FIRST_TWO)("%s: the stack holds no parameter", (_case, message, parameter) => {
			const error = new Error(message);
			const original = String(error.stack);
			const frames = original.slice(original.indexOf(message) + message.length);
			expect(frames, "V8 wrote real frames after the message").toMatch(/^\n {4}at /);

			const stack = String(logAndRead(error).stack);

			expect(stack).toBe(`Error: Failed query: select 1 where a = $1\nparams: [redacted]${frames}`);
			expect(stack).not.toContain(parameter);
			expect(stack).not.toContain("at fake (x.ts:1:1)");
		});

		it("every verbatim occurrence of the message loses its parameters", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nError: ${message}\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nError: Failed query: x\nparams: [redacted]\n    at g (b.ts:2:2)",
			);
		});

		it("without the message verbatim, everything after params: goes", () => {
			const stack = "Error: other text\nFailed query: x\nparams: y\n    at f (a.ts:1:1)";

			expect(
				logAndRead(Object.assign(new Error("Failed query: x\nparams: z"), { stack })).stack,
			).toBe("Error: other text\nFailed query: x\nparams: [redacted]");
		});

		it("a failed query beside the message in the stack loses everything after its params", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nCaused by: Failed query: q\nparams: secret\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nCaused by: Failed query: q\nparams: [redacted]",
			);
		});

		it("a params line after the message counts: the message held a failed query", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nparams: z\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nparams: [redacted]",
			);
		});

		it("a failed query before the message in the stack loses everything after its params", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Failed query: q\nparams: secret\nError: ${message}\n    at f (a.ts:1:1)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Failed query: q\nparams: [redacted]",
			);
		});

		it("a message without a failed query leaves the stack to the general rule", () => {
			const stack = "Error: plain\n    at f (a.ts:1:1)";

			expect(logAndRead(Object.assign(new Error("plain"), { stack })).stack).toBe(stack);
		});
	});

	describe("together with secret redaction", () => {
		it("a secret among the parameters becomes one [redacted]", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };

			expect(logAndRead(new Error("Failed query: x\nparams: abcdefgh"), env).message).toBe(
				"Failed query: x\nparams: [redacted]",
			);
		});

		it("a secret in the SQL is redacted as before; the parameters too", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };

			expect(logAndRead(new Error("Failed query: abcdefgh\nparams: y"), env).message).toBe(
				"Failed query: [redacted]\nparams: [redacted]",
			);
		});

		it("a secret's encoded form in the SQL is redacted; the parameters too", () => {
			const env = { DATABASE_PASSWORD: "p/w#s3cr3t" };

			expect(logAndRead(new Error("Failed query: p%2Fw%23s3cr3t\nparams: y"), env).message).toBe(
				"Failed query: [redacted]\nparams: [redacted]",
			);
		});

		it("a secret across the params line joins the parameters' [redacted]", () => {
			const env = { DATABASE_PASSWORD: "x\nparams: y" };

			expect(logAndRead(new Error("Failed query: x\nparams: y,z"), env).message).toBe(
				"Failed query: [redacted]",
			);
		});

		it("a secret that only touches the parameters stays a [redacted] of its own", () => {
			const env = { DATABASE_PASSWORD: "x\nparams: " };

			expect(logAndRead(new Error("Failed query: x\nparams: y"), env).message).toBe(
				"Failed query: [redacted][redacted]",
			);
		});

		it("in a stack, the frames stay and the secret goes", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at abcdefgh (a.ts:1:1)`;

			expect(logAndRead(Object.assign(new Error(message), { stack }), env).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at [redacted] (a.ts:1:1)",
			);
		});
	});
});

// A health check that catches a failure logs it with the record's `error`
// (#44, point 6, as amended on 2026-12-17), so the same rule holds there.
describe("logHealthCheckFailure redacts every query parameter", () => {
	/** The one `health_check_failed` line logged for `error`, parsed. */
	function healthLine(error: unknown, env: Record<string, string> = {}): Record<string, unknown> {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			logHealthCheckFailure({ check: "database", error, env });
			expect(errorSpy, "exactly one line").toHaveBeenCalledTimes(1);
			return JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
		} finally {
			errorSpy.mockRestore();
		}
	}

	it("logs a DrizzleQueryError's SQL without its parameters, in the line's shape", () => {
		const error = new DrizzleQueryError("select 1 where a = $1", ["ada@example.com"]);

		expect(healthLine(error)).toEqual({
			message: "health_check_failed",
			check: "database",
			error: {
				name: "DrizzleQueryError",
				message: "Failed query: select 1 where a = $1\nparams: [redacted]",
				stack: expect.not.stringContaining("ada@example.com"),
			},
		});
	});

	it("joins a secret in the parameters into their one [redacted]", () => {
		const error = new Error("Failed query: abcdefgh\nparams: x,abcdefgh");

		expect(healthLine(error, { DATABASE_PASSWORD: "abcdefgh" }).error).toMatchObject({
			message: "Failed query: [redacted]\nparams: [redacted]",
		});
	});

	it("redacts the parameters of a thrown string", () => {
		expect(healthLine("Failed query: x\nparams: y").error).toEqual({
			name: "NonError",
			message: "Failed query: x\nparams: [redacted]",
		});
	});
});

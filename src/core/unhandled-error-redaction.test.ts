import { vi } from "vitest";
import { logUnhandledError } from "./unhandled-error";

/**
 * The redaction rule: every character of a logged text that belongs to a
 * literal occurrence of a secret value, as stored or percent-encoded, is
 * redacted. Occurrences are found on the original text, overlapping occurrences
 * of one value included; those that share at least one character become one
 * `[redacted]`, those that only touch stay separate.
 */
describe("logUnhandledError redacts every character of every secret", () => {
	type LoggedError = { name: string; message: string; stack?: string };

	function logAndRead(env: Record<string, string>, error: unknown): LoggedError {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			logUnhandledError(error, { requestId: "r1", method: "GET", route: "/api/clients/:id" }, env);
			expect(errorSpy, "exactly one record").toHaveBeenCalledTimes(1);
			return (JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as { error: LoggedError }).error;
		} finally {
			errorSpy.mockRestore();
		}
	}

	/** The keys `undefined` leaves unset are left out of `env`. */
	function envOf(values: [string, string | undefined][]): Record<string, string> {
		const env: Record<string, string> = {};
		for (const [key, value] of values) if (value !== undefined) env[key] = value;
		return env;
	}

	/** Case, A, B, input, logged text; `undefined` is unset. */
	const ROWS: [string, string | undefined, string | undefined, string, string][] = [
		["prefix", "abcdefgh", "abcdefgh-tail", "tok abcdefgh-tail", "tok [redacted]"],
		["middle", "cdefghij", "abcdefghijkl", "tok abcdefghijkl", "tok [redacted]"],
		["suffix", "efghijkl", "abcdefghijkl", "tok abcdefghijkl", "tok [redacted]"],
		["partial overlap", "abcdefgh", "efghIJKL", "tok abcdefghIJKL", "tok [redacted]"],
		["overlaps itself", undefined, "abababab", "tok ababababab", "tok [redacted]"],
		["same value twice", "abcdefgh", "abcdefgh", "tok abcdefgh", "tok [redacted]"],
		["touching", "abcdefgh", "IJKLMNOP", "tok abcdefghIJKLMNOP", "tok [redacted][redacted]"],
		[
			"one value repeated",
			"abcdefgh",
			undefined,
			"abcdefgh abcdefghabcdefgh",
			"[redacted] [redacted][redacted]",
		],
		["no occurrence", "abcdefgh", "efghIJKL", "tok abcdefgIJKL", "tok abcdefgIJKL"],
		["the whole text", "abcdefgh", "efghIJKL", "abcdefghIJKL", "[redacted]"],
		["at the start", "abcdefgh", "efghIJKL", "abcdefghIJKL tok", "[redacted] tok"],
		[
			"contained and also alone",
			"cdefghij",
			"abcdefghijkl",
			"abcdefghijkl cdefghij",
			"[redacted] [redacted]",
		],
		[
			"an overlap, then a touching occurrence",
			"abcdefgh",
			"efghIJKL",
			"abcdefghIJKLabcdefgh",
			"[redacted][redacted]",
		],
		[
			"overlapping a value that overlaps itself",
			"babIJKLM",
			"abababab",
			"tok abababababIJKLM tok",
			"tok [redacted] tok",
		],
		["matched on the original text only", "abcdefgh", "redacted", "tok abcdefgh", "tok [redacted]"],
		[
			"an encoded form overlapping another secret",
			"p/w#s3cr3t",
			"s3cr3t-tail",
			"pg://u:p%2Fw%23s3cr3t-tail@db",
			"pg://u:[redacted]@db",
		],
		[
			"another secret overlapping an encoded form's start",
			"s3cr3t/tail",
			"pre-s3cr3t",
			"pre-s3cr3t%2Ftail",
			"[redacted]",
		],
		[
			"an encoded form touching another secret",
			"p/w#s3cr3t",
			"IJKLMNOP",
			"p%2Fw%23s3cr3tIJKLMNOP",
			"[redacted][redacted]",
		],
	];

	it("redacts a username and a password that overlap, leaving no tail", () => {
		const env = { DATABASE_USERNAME: "abcdefgh12345678", DATABASE_PASSWORD: "12345678ijklmnop" };

		expect(logAndRead(env, new Error("abcdefgh12345678ijklmnop")).message).toBe("[redacted]");
	});

	it.each([
		["abcdefgh", "IJKLMNOP", "efghIJKL"],
		["abcdefgh", "efghIJKL", "IJKLMNOP"],
		["IJKLMNOP", "abcdefgh", "efghIJKL"],
		["IJKLMNOP", "efghIJKL", "abcdefgh"],
		["efghIJKL", "abcdefgh", "IJKLMNOP"],
		["efghIJKL", "IJKLMNOP", "abcdefgh"],
	])("joins two touching occurrences that a third overlaps: %s, %s, %s", (a, b, c) => {
		const env = { DATABASE_HOST: a, DATABASE_USERNAME: b, DATABASE_PASSWORD: c };

		expect(logAndRead(env, new Error("tok abcdefghIJKLMNOP")).message).toBe("tok [redacted]");
	});

	/** Every place a logged text comes from: what is thrown, and where its text lands. */
	const FIELDS: [string, (input: string) => unknown, (logged: LoggedError) => unknown][] = [
		["error.message", (input) => new Error(input), (e) => e.message],
		["error.name", (input) => Object.assign(new Error("x"), { name: input }), (e) => e.name],
		["error.stack", (input) => Object.assign(new Error("x"), { stack: input }), (e) => e.stack],
		["a thrown string", (input) => input, (e) => (e.name === "NonError" ? e.message : e)],
	];

	/** `DATABASE_USERNAME` comes before `DATABASE_PASSWORD` in `SECRET_NAMES`. */
	describe.each([
		["A in DATABASE_PASSWORD, B in DATABASE_USERNAME", "DATABASE_PASSWORD", "DATABASE_USERNAME"],
		["A in DATABASE_USERNAME, B in DATABASE_PASSWORD", "DATABASE_USERNAME", "DATABASE_PASSWORD"],
	])("%s", (_order, keyA, keyB) => {
		describe.each(FIELDS)("in %s", (_field, thrown, text) => {
			it.each(ROWS)("%s", (_case, a, b, input, expected) => {
				const env = envOf([
					[keyA, a],
					[keyB, b],
				]);

				expect(text(logAndRead(env, thrown(input)))).toBe(expected);
			});
		});
	});
});

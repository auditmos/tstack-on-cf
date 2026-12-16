import { vi } from "vitest";
import { logUnhandledError, SECRET_NAMES } from "./unhandled-error";

const CONTEXT = { requestId: "r1", method: "GET", route: "serverFn:example" };

/** Calls the function with `console.error` captured; returns the raw string and the parsed record. */
function logged(error: unknown, env: unknown): { raw: string; record: Record<string, unknown> } {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		logUnhandledError(error, CONTEXT, env);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		const args = errorSpy.mock.calls[0] ?? [];
		expect(args).toHaveLength(1);
		const raw = args[0] as string;
		expect(typeof raw).toBe("string");
		return { raw, record: JSON.parse(raw) as Record<string, unknown> };
	} finally {
		errorSpy.mockRestore();
	}
}

function loggedError(error: unknown, env: unknown): Record<string, unknown> {
	return logged(error, env).record.error as Record<string, unknown>;
}

/** An error whose stack carries `secret` on a line of its own, apart from the message. */
function errorWithStack(message: string, stackLine: string): Error {
	const error = new Error(message);
	error.stack = `Error: ${message}\n    at connect (${stackLine})`;
	return error;
}

class UnnamedError extends Error {}

class NamedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CustomName";
	}
}

function renamed(name: string): Error {
	const error = new Error("m");
	error.name = name;
	return error;
}

describe("logUnhandledError record", () => {
	it("logs a thrown string as a NonError with the context it was given", () => {
		const { record } = logged("boom", {});

		expect(record).toEqual({
			message: "unhandled_error",
			requestId: "r1",
			method: "GET",
			route: "serverFn:example",
			error: { name: "NonError", message: "boom" },
		});
	});

	it.each([
		{ label: "a number", value: 42, message: "42" },
		{ label: "undefined", value: undefined, message: "undefined" },
		{ label: "null", value: null, message: "null" },
		{ label: "a plain object", value: { a: 1 }, message: "[object Object]" },
		{
			label: "an object without a prototype",
			value: Object.create(null),
			message: "[object Object]",
		},
	])("logs $label as a NonError of its String() form", ({ value, message }) => {
		expect(loggedError(value, {})).toEqual({ name: "NonError", message });
	});

	it("logs an Error's stack", () => {
		const error = loggedError(new Error("m"), {});

		expect(error.stack).toEqual(expect.stringContaining("Error: m\n"));
	});

	it.each([
		["undefined", undefined],
		["empty", ""],
	])("leaves the stack out, not empty, when an Error's stack is %s", (_label, stack) => {
		const error = new Error("m");
		error.stack = stack;

		expect(loggedError(error, {})).toEqual({ name: "Error", message: "m" });
	});
});

describe("logUnhandledError error name", () => {
	// `name`, except where a subclass left it at the inherited "Error" (Hono's
	// HTTPException does): then the class's own name says more.
	it.each([
		{ label: "a plain Error", error: new Error("m"), name: "Error" },
		{ label: "a built-in subclass", error: new TypeError("m"), name: "TypeError" },
		{ label: "a subclass that sets name", error: new NamedError("m"), name: "CustomName" },
		{
			label: "a subclass that leaves name at Error",
			error: new UnnamedError("m"),
			name: "UnnamedError",
		},
		{ label: "a plain Error renamed", error: renamed("AbortError"), name: "AbortError" },
		{ label: "an anonymous subclass", error: new (class extends Error {})("m"), name: "Error" },
	])("names $label $name", ({ error, name }) => {
		expect(loggedError(error, {}).name).toBe(name);
	});
});

describe("logUnhandledError redaction", () => {
	// Every secret name, at the length bound, in each place a secret can stand.
	const cases = SECRET_NAMES.flatMap((name) => [
		{ name, value: "abcdefgh", redacted: true },
		{ name, value: "abcdefg", redacted: false },
	]);

	it.each(cases)(
		"$name of length $value.length in the message: redacted $redacted",
		({ name, value, redacted }) => {
			const { raw, record } = logged(new Error(`failed with ${value}.`), { [name]: value });
			const error = record.error as { message: string };

			expect(error.message).toBe(`failed with ${redacted ? "[redacted]" : value}.`);
			expect(raw.includes(value)).toBe(!redacted);
		},
	);

	it.each(cases)(
		"$name of length $value.length in the stack only: redacted $redacted",
		({ name, value, redacted }) => {
			const error = loggedError(errorWithStack("failed", `pg://${value}@db`), { [name]: value });

			expect(error.message).toBe("failed");
			expect(error.stack).toBe(
				`Error: failed\n    at connect (pg://${redacted ? "[redacted]" : value}@db)`,
			);
		},
	);

	it.each(cases)(
		"$name of length $value.length in a thrown non-Error: redacted $redacted",
		({ name, value, redacted }) => {
			const error = loggedError(`failed with ${value}`, { [name]: value });

			expect(error).toEqual({
				name: "NonError",
				message: `failed with ${redacted ? "[redacted]" : value}`,
			});
		},
	);

	it("redacts every occurrence and every secret at once", () => {
		const env = {
			DATABASE_HOST: "db.internal.example",
			DATABASE_USERNAME: "app-user-01",
			DATABASE_PASSWORD: "s3cr3t-pass-123",
		};
		const message =
			"app-user-01:s3cr3t-pass-123@db.internal.example rejected app-user-01 (s3cr3t-pass-123)";
		const { raw, record } = logged(new Error(message), env);

		expect((record.error as { message: string }).message).toBe(
			"[redacted]:[redacted]@[redacted] rejected [redacted] ([redacted])",
		);
		for (const value of Object.values(env)) expect(raw).not.toContain(value);
	});

	it("redacts a secret containing another whole, not around the shorter one", () => {
		const env = { DATABASE_USERNAME: "neonuser1", DATABASE_PASSWORD: "neonuser1-pass" };
		const { raw, record } = logged(new Error("auth neonuser1-pass"), env);

		expect((record.error as { message: string }).message).toBe("auth [redacted]");
		expect(raw).not.toContain("-pass");
	});

	it("redacts a secret holding a quote and a backslash, which JSON would escape", () => {
		const secret = 'pa"ss\\word-123';
		const { raw, record } = logged(new Error(`bad password ${secret}`), {
			DATABASE_PASSWORD: secret,
		});

		expect((record.error as { message: string }).message).toBe("bad password [redacted]");
		expect(raw).not.toContain(JSON.stringify(secret).slice(1, -1));
	});

	it("keeps the value of an env key that is not a secret", () => {
		const error = loggedError(new Error("call https://example.com failed"), {
			PUBLIC_URL: "https://example.com",
		});

		expect(error.message).toBe("call https://example.com failed");
	});

	it("ignores a secret name bound to a non-string value", () => {
		const error = loggedError(new Error("failed 12345678"), { DATABASE_PASSWORD: 12345678 });

		expect(error.message).toBe("failed 12345678");
	});

	it.each([
		["undefined", undefined],
		["null", null],
		["empty", {}],
	])("logs unredacted with a %s env", (_label, env) => {
		const error = loggedError(new Error("failed s3cr3t-pass-123"), env);

		expect(error.message).toBe("failed s3cr3t-pass-123");
	});
});

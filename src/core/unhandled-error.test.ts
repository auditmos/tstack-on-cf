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

const SECRET = "s3cr3t-pass-123";
const SECRET_ENV = { DATABASE_PASSWORD: SECRET };

function cyclic(): object {
	const value: Record<string, unknown> = {};
	value.self = value;
	return value;
}

function revokedProxy(): object {
	const { proxy, revoke } = Proxy.revocable({}, {});
	revoke();
	return proxy;
}

interface Form {
	label: string;
	make: () => unknown;
	/** The form as a message: `String(value)`, else its tag, else `[unprintable]`; secrets redacted. */
	text: string;
}

/** Every kind of value JavaScript lets a thrown value, or an `Error`'s field, hold. */
const FORMS: Form[] = [
	{ label: "undefined", make: () => undefined, text: "undefined" },
	{ label: "null", make: () => null, text: "null" },
	{ label: "a number", make: () => 42, text: "42" },
	{ label: "a bigint", make: () => 10n, text: "10" },
	{ label: "a symbol", make: () => Symbol("s"), text: "Symbol(s)" },
	{ label: "an array", make: () => ["email must be an email"], text: "email must be an email" },
	{ label: "a plain object", make: () => ({ a: 1 }), text: "[object Object]" },
	{
		label: "an object without a prototype",
		make: () => Object.create(null),
		text: "[object Object]",
	},
	{ label: "an object containing itself", make: cyclic, text: "[object Object]" },
	{ label: "an array holding a secret", make: () => [`x ${SECRET}`], text: "x [redacted]" },
	{ label: "an empty string", make: () => "", text: "" },
	{
		label: "an object whose toString throws",
		make: () => ({
			toString: () => {
				throw new TypeError("no string");
			},
		}),
		text: "[object Object]",
	},
	{ label: "a revoked proxy", make: revokedProxy, text: "[unprintable]" },
];

/** A field whose read throws: a getter, or a proxy in front of the error. */
const THROWING_GETTER = {
	get: () => {
		throw new TypeError("unreadable");
	},
};

function withField(error: Error, field: string, value: unknown): Error {
	return Object.defineProperty(error, field, { value, configurable: true });
}

function withThrowingField(error: Error, field: string): Error {
	return Object.defineProperty(error, field, { ...THROWING_GETTER, configurable: true });
}

/** Logged with a secret in the env; one call, one string (checked by `logged`), and the secret nowhere in it. */
function loggedSafely(error: unknown): Record<string, unknown> {
	const { raw, record } = logged(error, SECRET_ENV);
	expect(raw).not.toContain(SECRET);
	return record.error as Record<string, unknown>;
}

// One record of the error it was given, whose name, message and stack (when
// present) are strings, and never a throw: whatever the thrown value, or an
// Error's fields, hold. JavaScript does not enforce an Error's field types.
describe("logUnhandledError with any value in any position", () => {
	const origStack = expect.stringContaining("Error: orig");

	/**
	 * `name` and `message` exactly, and `stack` absent or a string. V8 formats a
	 * stack's first line when it is first read, from `name` and `message` as they
	 * are then, and that read throws for some of them, so its text is V8's.
	 */
	function expectNameAndMessage(error: unknown, name: string, message: string): void {
		const { stack, ...rest } = loggedSafely(error);
		expect(rest).toEqual({ name, message });
		expect(stack === undefined || typeof stack === "string").toBe(true);
	}

	/** An "orig" Error whose stack was read, so it is fixed, before `field` is set to `value`. */
	function readThenSet(field: string, value: unknown): Error {
		const error = new Error("orig");
		expect(error.stack).toEqual(origStack);
		return withField(error, field, value);
	}

	it.each(FORMS)("logs $label thrown as a NonError of its text", ({ make, text }) => {
		expect(loggedSafely(make())).toEqual({ name: "NonError", message: text });
	});

	it.each(FORMS)("logs an Error whose message is $label with that text", ({ make, text }) => {
		expectNameAndMessage(withField(new Error("orig"), "message", make()), "Error", text);
	});

	it.each(FORMS)("keeps a read stack when the message is $label", ({ make, text }) => {
		const error = readThenSet("message", make());

		expect(loggedSafely(error)).toEqual({ name: "Error", message: text, stack: origStack });
	});

	it.each(FORMS)("leaves out a stack that is $label", ({ make }) => {
		const error = withField(new Error("orig"), "stack", make());

		expect(loggedSafely(error)).toEqual({ name: "Error", message: "orig" });
	});

	it.each(FORMS)("names an Error whose name is $label by its class", ({ make }) => {
		expectNameAndMessage(withField(new Error("orig"), "name", make()), "Error", "orig");
	});

	it.each(FORMS)("keeps a read stack when the name is $label", ({ make }) => {
		const error = readThenSet("name", make());

		expect(loggedSafely(error)).toEqual({ name: "Error", message: "orig", stack: origStack });
	});

	it.each(FORMS)("names a subclass whose name is $label by its class", ({ make }) => {
		const error = withField(new UnnamedError("orig"), "name", make());

		expect(loggedSafely(error).name).toBe("UnnamedError");
	});

	it.each(FORMS)("names an Error whose constructor is $label Error", ({ make }) => {
		const error = withField(new Error("orig"), "constructor", make());

		expect(loggedSafely(error)).toEqual({ name: "Error", message: "orig", stack: origStack });
	});

	it("logs a message whose read throws as undefined", () => {
		expectNameAndMessage(withThrowingField(new Error("orig"), "message"), "Error", "undefined");
	});

	it("leaves out a stack whose read throws", () => {
		const error = withThrowingField(new Error("orig"), "stack");

		expect(loggedSafely(error)).toEqual({ name: "Error", message: "orig" });
	});

	it.each(["name", "constructor"])("names an Error whose %s read throws Error", (field) => {
		expectNameAndMessage(withThrowingField(new Error("orig"), field), "Error", "orig");
	});

	it("names an Error whose constructor's name read throws Error", () => {
		const errorClass = Object.defineProperty(() => {}, "name", {
			...THROWING_GETTER,
			configurable: true,
		});
		const error = withField(new Error("orig"), "constructor", errorClass);

		expect(loggedSafely(error).name).toBe("Error");
	});

	it.each(FORMS)("names an Error whose constructor's name is $label Error", ({ make }) => {
		const errorClass = Object.defineProperty(() => {}, "name", {
			value: make(),
			configurable: true,
		});
		const error = withField(new Error("orig"), "constructor", errorClass);

		expect(loggedSafely(error).name).toBe("Error");
	});

	it("logs a proxy in front of an Error whose every read throws", () => {
		const error = new Proxy(new Error("orig"), THROWING_GETTER);

		expect(loggedSafely(error)).toEqual({ name: "Error", message: "undefined" });
	});

	it("redacts a secret in an Error's own name", () => {
		const error = withField(new Error("orig"), "name", `x ${SECRET}`);

		expect(loggedSafely(error).name).toBe("x [redacted]");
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

describe("logUnhandledError redaction of a secret's percent-encoded form", () => {
	// A connection string carries the credentials encoded. The bound is on the
	// stored value: `p/w#123` encodes to 11 characters and is still too short.
	const cases = SECRET_NAMES.flatMap((name) =>
		[
			{ name, value: "p/w#1234", redacted: true },
			{ name, value: "p/w#123", redacted: false },
		].flatMap((c) => [
			{ ...c, form: "raw", text: c.value },
			{ ...c, form: "encoded", text: encodeURIComponent(c.value) },
		]),
	);

	it.each(cases)(
		"$name $value, $form, in the message: redacted $redacted",
		({ name, value, text, redacted }) => {
			const { raw, record } = logged(new Error(`failed with ${text}.`), { [name]: value });

			expect((record.error as { message: string }).message).toBe(
				`failed with ${redacted ? "[redacted]" : text}.`,
			);
			expect(raw.includes(text)).toBe(!redacted);
		},
	);

	it.each(cases)(
		"$name $value, $form, in the stack only: redacted $redacted",
		({ name, value, text, redacted }) => {
			const error = loggedError(errorWithStack("failed", `pg://u:${text}@db`), { [name]: value });

			expect(error.stack).toBe(
				`Error: failed\n    at connect (pg://u:${redacted ? "[redacted]" : text}@db)`,
			);
		},
	);

	it.each(cases)(
		"$name $value, $form, in a thrown non-Error: redacted $redacted",
		({ name, value, text, redacted }) => {
			const error = loggedError(`failed with ${text}`, { [name]: value });

			expect(error).toEqual({
				name: "NonError",
				message: `failed with ${redacted ? "[redacted]" : text}`,
			});
		},
	);

	it.each(cases)(
		"$name $value, $form, in an Error's own name: redacted $redacted",
		({ name, value, text, redacted }) => {
			const error = loggedError(renamed(`Err ${text}`), { [name]: value });

			expect(error.name).toBe(`Err ${redacted ? "[redacted]" : text}`);
		},
	);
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

	it("redacts p/w#s3cr3t-123 and p%2Fw%23s3cr3t-123 in the message and the stack", () => {
		const error = errorWithStack(
			"bad password p/w#s3cr3t-123 in postgres://u:p%2Fw%23s3cr3t-123@db",
			"postgres://u:p%2Fw%23s3cr3t-123@db, raw p/w#s3cr3t-123",
		);
		const { raw, record } = logged(error, { DATABASE_PASSWORD: "p/w#s3cr3t-123" });

		expect(record.error).toEqual({
			name: "Error",
			message: "bad password [redacted] in postgres://u:[redacted]@db",
			stack:
				"Error: bad password [redacted] in postgres://u:[redacted]@db\n" +
				"    at connect (postgres://u:[redacted]@db, raw [redacted])",
		});
		expect(raw).not.toContain("p/w#s3cr3t-123");
		expect(raw).not.toContain("p%2Fw%23s3cr3t-123");
	});

	it("redacts a secret that has no encoded form (a lone surrogate) raw, without throwing", () => {
		const secret = "\uD800-secret123";
		const error = loggedError(new Error(`bad password ${secret}`), { DATABASE_PASSWORD: secret });

		expect(error.message).toBe("bad password [redacted]");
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

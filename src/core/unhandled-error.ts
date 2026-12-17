/**
 * The Worker's secrets: `secrets.required` in `wrangler.jsonc`, which
 * `src/secrets-contract.test.ts` keeps this list equal to. No caller passes a
 * secret into an error, but a driver can echo the credentials it was given
 * inside its message (a Neon connection error does), and that message is logged.
 */
export const SECRET_NAMES = ["DATABASE_HOST", "DATABASE_USERNAME", "DATABASE_PASSWORD"] as const;

/** Shorter values match too much unrelated text (`neon`) to be worth replacing. */
const MIN_REDACTABLE_LENGTH = 8;

/** Where an unexpected error happened: what the record says besides the error itself. */
export interface UnhandledErrorContext {
	requestId: string;
	method: string;
	/** The route pattern (`/api/clients/:id`), never the URL, which carries ids and the query. */
	route: string;
}

interface ErrorRecord {
	name: string;
	message: string;
	stack?: string;
}

/**
 * The env's secret values worth redacting, each also percent-encoded (the
 * form a connection string carries it in), longest first, so a secret
 * containing another is replaced whole. The length bound is on the stored value.
 */
function secretValues(env: unknown): string[] {
	if (typeof env !== "object" || env === null) return [];
	const record = env as Record<string, unknown>;
	const values: string[] = [];
	for (const name of SECRET_NAMES) {
		const value = record[name];
		if (typeof value === "string" && value.length >= MIN_REDACTABLE_LENGTH) {
			values.push(value, ...encodedForm(value));
		}
	}
	return values.sort((a, b) => b.length - a.length);
}

/** `encodeURIComponent(value)` where it differs; none for a lone surrogate, which has no encoded form. */
function encodedForm(value: string): string[] {
	try {
		const encoded = encodeURIComponent(value);
		return encoded === value ? [] : [encoded];
	} catch {
		return [];
	}
}

function redact(text: string, secrets: string[]): string {
	let out = text;
	for (const secret of secrets) out = out.replaceAll(secret, "[redacted]");
	return out;
}

/**
 * `String(value)`; else its tag, when it cannot become a string
 * (`Object.create(null)`, a `toString` that throws); else `[unprintable]`
 * (a revoked proxy), so logging never throws.
 */
function describeValue(value: unknown): string {
	try {
		return String(value);
	} catch {
		try {
			return Object.prototype.toString.call(value);
		} catch {
			return "[unprintable]";
		}
	}
}

/**
 * `value[key]`, or `undefined` when reading it throws (a getter, a proxy).
 * JavaScript does not enforce an `Error`'s field types, so nothing read here is
 * trusted to be what `Error` declares.
 */
function readField(value: object, key: string): unknown {
	try {
		return Reflect.get(value, key);
	} catch {
		return undefined;
	}
}

function isError(value: unknown): value is Error {
	try {
		return value instanceof Error;
	} catch {
		// A revoked proxy throws when asked for its prototype.
		return false;
	}
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * The error's own `name`; its class's name where `name` says nothing: not a
 * non-empty string, or the inherited "Error" that a subclass such as Hono's
 * `HTTPException` leaves; "Error" when the class has no usable name either.
 */
function errorName(error: Error): string {
	const own = nonEmptyString(readField(error, "name"));
	if (own !== undefined && own !== "Error") return own;
	const errorClass = readField(error, "constructor");
	const className =
		typeof errorClass === "function" ? nonEmptyString(readField(errorClass, "name")) : undefined;
	return className ?? "Error";
}

/** Redacted before `JSON.stringify`: a secret with a `"` or `\` would no longer match once escaped. */
function describeError(error: unknown, secrets: string[]): ErrorRecord {
	if (!isError(error)) {
		return { name: "NonError", message: redact(describeValue(error), secrets) };
	}
	const stack = nonEmptyString(readField(error, "stack"));
	return {
		name: redact(errorName(error), secrets),
		message: redact(describeValue(readField(error, "message")), secrets),
		...(stack ? { stack: redact(stack, secrets) } : {}),
	};
}

/**
 * The message {@link logUnhandledError} would record for `error`, redacted the
 * same way, for another log line that may carry a driver's message (the
 * readiness check). Never throws, whatever `error` or its `message` holds.
 */
export function redactedErrorMessage(error: unknown, env: unknown): string {
	return describeError(error, secretValues(env)).message;
}

/**
 * Writes the one log record of an unexpected error (#44, point 6), once, as a
 * JSON string. It carries the correlation id, the method and the matched route
 * pattern, never the URL, headers or body; the values of the env's
 * {@link SECRET_NAMES} of 8 or more characters become `[redacted]`, raw and
 * percent-encoded.
 */
export function logUnhandledError(
	error: unknown,
	context: UnhandledErrorContext,
	env: unknown,
): void {
	const record = {
		message: "unhandled_error",
		requestId: context.requestId,
		method: context.method,
		route: context.route,
		error: describeError(error, secretValues(env)),
	};
	// biome-ignore lint/suspicious/noConsole: this function is the log pipeline
	console.error(JSON.stringify(record));
}

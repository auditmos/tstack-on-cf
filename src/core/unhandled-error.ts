/**
 * The Worker's secrets: each `bindings.secret()` in `cloudflare.config.ts`, which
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

/** An error's `cause`, one level deep and without a stack. */
interface CauseRecord {
	name: string;
	message: string;
	/** The cause's `code` when it is a string: a Postgres SQLSTATE such as `23505`. */
	code?: string;
}

interface ErrorRecord {
	name: string;
	message: string;
	stack?: string;
	cause?: CauseRecord;
}

/**
 * The env's secret values worth redacting, each also percent-encoded (the
 * form a connection string carries it in). The length bound is on the stored
 * value. Order does not matter: `redact` finds every form on the original text.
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
	return values;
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

/** A half-open range of a logged text to redact. */
interface Span {
	start: number;
	end: number;
}

/** Drizzle's message for a failed query: `Failed query: <SQL>\nparams: <values>`. */
const FAILED_QUERY = "Failed query: ";
const QUERY_PARAMS = "\nparams: ";

/**
 * Where the parameters start: just past the first `\nparams: ` that follows a
 * `Failed query: `, or past the first `\nparams: ` at all when the text is
 * known to come after one. -1 when there is none.
 */
function paramsStart(text: string, afterFailedQuery = false): number {
	const query = afterFailedQuery ? 0 : text.indexOf(FAILED_QUERY);
	if (query === -1) return -1;
	const params = text.indexOf(QUERY_PARAMS, afterFailedQuery ? 0 : query + FAILED_QUERY.length);
	return params === -1 ? -1 : params + QUERY_PARAMS.length;
}

/** A failed query's parameters in a logged text: everything after its `params: `. The SQL stays. */
function paramSpans(text: string): Span[] {
	const start = paramsStart(text);
	return start === -1 ? [] : [{ start, end: text.length }];
}

/**
 * A stack keeps its frames: each verbatim occurrence of the message loses only
 * its own parameters, and a `\nparams: ` elsewhere after a failed query loses
 * everything after it. Without the message verbatim, everything after
 * `params: ` goes, frames included, since the end of the parameters is unknown.
 */
function stackParamSpans(stack: string, message: string): Span[] {
	const inMessage = paramsStart(message);
	if (inMessage === -1 || !stack.includes(message)) return paramSpans(stack);

	const spans: Span[] = [];
	let from = 0;
	for (let at = stack.indexOf(message); at !== -1; at = stack.indexOf(message, from)) {
		const stray = paramsStart(stack.slice(from, at), from > 0);
		if (stray !== -1) return [...spans, { start: from + stray, end: stack.length }];
		spans.push({ start: at + inMessage, end: at + message.length });
		from = at + message.length;
	}
	const stray = paramsStart(stack.slice(from), true);
	return stray === -1 ? spans : [...spans, { start: from + stray, end: stack.length }];
}

/**
 * Every character that belongs to an occurrence of a secret (any of its forms)
 * is redacted, and so is every character of `withheld` (a query's parameters).
 * Occurrences are found on the original text, overlapping ones of one value
 * included, so no secret's tail survives another's replacement. Spans that
 * share a character become one `[redacted]`; those that only touch stay separate.
 */
function redact(text: string, secrets: string[], withheld: Span[] = []): string {
	const spans: Span[] = [...withheld];
	for (const secret of secrets) {
		for (let at = text.indexOf(secret); at !== -1; at = text.indexOf(secret, at + 1)) {
			spans.push({ start: at, end: at + secret.length });
		}
	}
	spans.sort((a, b) => a.start - b.start);

	const merged: Span[] = [];
	for (const span of spans) {
		const last = merged.at(-1);
		if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
		else merged.push({ ...span });
	}

	let out = "";
	let from = 0;
	for (const { start, end } of merged) {
		out += `${text.slice(from, start)}[redacted]`;
		from = end;
	}
	return out + text.slice(from);
}

/** A logged text without its secrets and without a failed query's parameters. */
function redactLogged(text: string, secrets: string[]): string {
	return redact(text, secrets, paramSpans(text));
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

/**
 * The error's `cause`, where Drizzle keeps the database's reason: its own
 * message holds only the SQL. `name` and `message` are found and redacted as
 * the error's own, `code` kept when it is a string and redacted the same way
 * (a SQLSTATE is unchanged); one level deep, no stack.
 * `undefined` when there is none (Drizzle sets `cause: undefined`) or its read throws.
 */
function describeCause(error: Error, secrets: string[]): CauseRecord | undefined {
	const cause = readField(error, "cause");
	if (cause === undefined) return undefined;
	if (!isError(cause)) {
		return { name: "NonError", message: redactLogged(describeValue(cause), secrets) };
	}
	const code = readField(cause, "code");
	return {
		name: redactLogged(errorName(cause), secrets),
		message: redactLogged(describeValue(readField(cause, "message")), secrets),
		...(typeof code === "string" ? { code: redactLogged(code, secrets) } : {}),
	};
}

/**
 * Redacted before `JSON.stringify`: a secret with a `"` or `\` would no longer
 * match once escaped. A failed query's parameters go too; the stack keeps its
 * frames (`stackParamSpans`), found with the message as it was read.
 */
function describeError(error: unknown, secrets: string[]): ErrorRecord {
	if (!isError(error)) {
		return { name: "NonError", message: redactLogged(describeValue(error), secrets) };
	}
	const stack = nonEmptyString(readField(error, "stack"));
	const name = errorName(error);
	const message = describeValue(readField(error, "message"));
	const cause = describeCause(error, secrets);
	return {
		name: redactLogged(name, secrets),
		message: redactLogged(message, secrets),
		...(stack ? { stack: redact(stack, secrets, stackParamSpans(stack, message)) } : {}),
		...(cause ? { cause } : {}),
	};
}

/**
 * The record's `error` for `error`, redacted with `env`'s secrets, for a line
 * written outside the Worker (the seed script's `seed_failed`, with
 * `process.env`). Never throws.
 */
export function describeLoggedError(error: unknown, env: unknown): ErrorRecord {
	return describeError(error, secretValues(env));
}

/**
 * The one log line of a health check that caught a failure rather than letting
 * it propagate (#44, point 6, as amended on 2026-12-17):
 * `{ message: "health_check_failed", check, error }`, `check` naming what
 * failed (`database`), `error` described and redacted as
 * {@link logUnhandledError} describes it. Never throws.
 */
export function logHealthCheckFailure({
	check,
	error,
	env,
}: {
	check: string;
	error: unknown;
	env: unknown;
}): void {
	const line = {
		message: "health_check_failed",
		check,
		error: describeError(error, secretValues(env)),
	};
	// biome-ignore lint/suspicious/noConsole: this function is the health checks' log pipeline
	console.error(JSON.stringify(line));
}

/**
 * Writes the one log record of an unexpected error (#44, point 6), once, as a
 * JSON string. It carries the correlation id, the method and the matched route
 * pattern, never the URL, headers or body; the values of the env's
 * {@link SECRET_NAMES} of 8 or more characters become `[redacted]`, raw and
 * percent-encoded, and so do a failed Drizzle query's parameters.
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

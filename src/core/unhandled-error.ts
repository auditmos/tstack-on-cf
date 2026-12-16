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

/** The env's secret values worth redacting, longest first, so a secret containing another is replaced whole. */
function secretValues(env: unknown): string[] {
	if (typeof env !== "object" || env === null) return [];
	const record = env as Record<string, unknown>;
	const values: string[] = [];
	for (const name of SECRET_NAMES) {
		const value = record[name];
		if (typeof value === "string" && value.length >= MIN_REDACTABLE_LENGTH) values.push(value);
	}
	return values.sort((a, b) => b.length - a.length);
}

function redact(text: string, secrets: string[]): string {
	let out = text;
	for (const secret of secrets) out = out.replaceAll(secret, "[redacted]");
	return out;
}

/** `String(value)`, or its tag when it cannot become a string (`Object.create(null)`), so logging never throws. */
function describeValue(value: unknown): string {
	try {
		return String(value);
	} catch {
		return Object.prototype.toString.call(value);
	}
}

/** Redacted before `JSON.stringify`: a secret with a `"` or `\` would no longer match once escaped. */
function describeError(error: unknown, secrets: string[]): ErrorRecord {
	if (!(error instanceof Error)) {
		return { name: "NonError", message: redact(describeValue(error), secrets) };
	}
	return {
		// A subclass that leaves `name` at the inherited "Error" (Hono's
		// `HTTPException` does) is named by its class instead.
		name: error.name === "Error" ? error.constructor.name || error.name : error.name,
		message: redact(error.message, secrets),
		...(error.stack ? { stack: redact(error.stack, secrets) } : {}),
	};
}

/**
 * Writes the one log record of an unexpected error (#44, point 6), once, as a
 * JSON string. It carries the correlation id, the method and the matched route
 * pattern, never the URL, headers or body; the values of the env's
 * {@link SECRET_NAMES} of 8 or more characters become `[redacted]`.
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

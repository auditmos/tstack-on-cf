import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { type ErrorCode, isAnswerableAppError } from "@/core/errors";
import { logUnhandledError } from "@/core/unhandled-error";

/**
 * Prepared headers the answer never takes (#54): the request id, which stays
 * this request's, and the headers that describe the old body, not the JSON one
 * sent instead. A closed list: any other header is taken.
 */
const IGNORED_HEADERS = new Set([
	"x-request-id",
	"content-type",
	"content-length",
	"content-encoding",
	"content-language",
	"content-location",
	"content-disposition",
	"content-range",
	"transfer-encoding",
	"etag",
	"last-modified",
]);

/** The values of `Vary` lists, each once whatever its case, in the order they first appear. */
function varyValues(...lists: (string | null)[]): string[] {
	const values = new Map<string, string>();
	for (const list of lists) {
		for (const item of list?.split(",") ?? []) {
			const value = item.trim();
			if (value && !values.has(value.toLowerCase())) values.set(value.toLowerCase(), value);
		}
	}
	return [...values.values()];
}

/**
 * Adds a prepared response's headers to the ones already set: every
 * `Set-Cookie` beside the context's, `Vary` values merged into its `Vary`,
 * `IGNORED_HEADERS` left out, and any other header replacing one of the same
 * name. `Headers` gives every name in lower case, so case never matters.
 */
function addPreparedHeaders(c: Context, prepared: Headers): void {
	// Iterating yields each cookie on its own, and `c.header` would keep only the last.
	for (const cookie of prepared.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
	for (const [name, value] of prepared) {
		if (name === "set-cookie" || IGNORED_HEADERS.has(name)) continue;
		if (name !== "vary") {
			c.header(name, value);
			continue;
		}
		const vary = varyValues(c.res.headers.get("vary"), value);
		if (vary.length) c.header("Vary", vary.join(", "));
	}
}

/** The contract's codes (#44, point 2) for statuses that have their own row. */
const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
	400: "VALIDATION",
	401: "UNAUTHORIZED",
	403: "FORBIDDEN",
	404: "NOT_FOUND",
	409: "CONFLICT",
	429: "RATE_LIMITED",
};

/** An `HTTPException`'s code when its prepared body names none: any other 4xx is `BAD_REQUEST`, any 5xx `INTERNAL`. */
function codeForStatus(status: number): ErrorCode {
	return STATUS_CODES[status] ?? (status >= 500 ? "INTERNAL" : "BAD_REQUEST");
}

/** `text` parsed as JSON, or `undefined` when it is not JSON (`JSON.parse` never returns `undefined`). */
function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value ? value : undefined;
}

/** An `HTTPException`'s `error` when nothing it carries says more, by status. */
const STATUS_TEXTS: Partial<Record<number, string>> = {
	400: "Bad Request",
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	409: "Conflict",
	429: "Too Many Requests",
};

/** Any other 4xx is "Request failed", any 5xx "Internal server error". */
function textForStatus(status: number): string {
	return STATUS_TEXTS[status] ?? (status >= 500 ? "Internal server error" : "Request failed");
}

/**
 * An `HTTPException`'s body. A prepared JSON object's fields are kept as sent,
 * except four: `error` is its non-empty `error`, else the exception's message,
 * else the prepared body's text when that is not JSON (`bearerAuth`'s
 * `Unauthorized`), else the status text; `code` is its non-empty `code`, else
 * the status's; `field` is kept only when it is a string; `requestId` is
 * always this request's.
 */
async function httpExceptionBody(
	err: HTTPException,
	prepared: Response,
	requestId: string,
): Promise<Record<string, unknown>> {
	// The prepared body shares the exception's stream, so it is read only once.
	const text = await prepared.text();
	const json = parseJson(text);
	const { field, ...fields } = isJsonObject(json) ? json : {};
	const textMessage = json === undefined ? text : "";
	return {
		...fields,
		error:
			nonEmptyString(fields.error) ?? (err.message || textMessage || textForStatus(err.status)),
		code: nonEmptyString(fields.code) ?? codeForStatus(err.status),
		...(typeof field === "string" ? { field } : {}),
		requestId,
	};
}

/**
 * The API's one error renderer, wired as `apiHono.onError`. Every body carries
 * the request's id — the same one `requestId()` sends as `X-Request-Id` and the
 * log line records — so a client's report can be matched to the log.
 *
 * - `AppError` whose status is an integer from 400 to 599 → `{ error, code,
 *   field?, requestId }` with its status; `field` whenever it is a string, the
 *   empty string included, as for an `HTTPException`. Any other status (600,
 *   200, 302) is a wiring mistake, handled as "anything else" below
 * - `HTTPException` (Hono's own middleware throws these) → `{ error, code, field?, requestId }`
 *   plus a prepared JSON body's other fields, with its status; logged when its
 *   status is 500 or more. Its prepared response's headers are added to those
 *   already set: every `Set-Cookie` is kept beside the context's, `Vary` values
 *   are merged, `X-Request-Id` and the old body's headers (`Content-Type`,
 *   `Content-Length`, `Content-Encoding`, `Content-Language`, `Content-Location`,
 *   `Content-Disposition`, `Content-Range`, `Transfer-Encoding`, `ETag`,
 *   `Last-Modified`) are ignored, and any other header (a 401's
 *   `WWW-Authenticate`, a 429's `Retry-After`) replaces one of the same name
 * - anything else → logged, then a generic 500 `{ error, code: "INTERNAL", requestId }`
 *   whose message never leaves the Worker
 *
 * An `AppError` with a 400–599 status is a deliberate answer, so it is never
 * logged, a 5xx included. It takes any thrown value: `catchNonError` hands it
 * the ones that are not an `Error`, which Hono's `onError` never gets.
 */
export const onErrorHandler = async (
	err: unknown,
	c: Context<{ Bindings: Env }>,
): Promise<Response> => {
	const requestId = c.get("requestId");
	// `-1` is the endpoint's pattern even when a `*` middleware threw.
	const logUnexpected = () =>
		logUnhandledError(err, { requestId, method: c.req.method, route: routePath(c, -1) }, c.env);

	if (isAnswerableAppError(err)) {
		const body = {
			error: err.message,
			code: err.code,
			...(typeof err.field === "string" ? { field: err.field } : {}),
			requestId,
		};
		return c.json(body, err.status as ContentfulStatusCode);
	}

	if (err instanceof HTTPException) {
		if (err.status >= 500) logUnexpected();
		const prepared = err.getResponse();
		addPreparedHeaders(c, prepared.headers);
		return c.json(await httpExceptionBody(err, prepared, requestId), err.status);
	}

	logUnexpected();
	return c.json({ error: "Internal server error", code: "INTERNAL", requestId }, 500);
};

/**
 * Hands `onErrorHandler` a thrown value that is not an `Error` (#44, point 6,
 * 2026-12-17). Hono's `compose` passes only an `Error` to `onError` and
 * rethrows anything else, which would escape `apiHono.fetch`: Cloudflare would
 * answer its own 500 and nothing would be logged. Registered after the
 * middlewares that only add headers (`requestId()`, so the record and the body
 * carry the request's id; secure headers, CORS) and ahead of every other
 * middleware and route, so its 500 carries their headers. An `Error`
 * is rethrown, for Hono to hand to `onErrorHandler` as it does today.
 */
export const catchNonError: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
	try {
		await next();
	} catch (thrown) {
		if (thrown instanceof Error) throw thrown;
		// Set, not returned: Hono drops a returned response once one is set (a throw after `next()`).
		c.res = await onErrorHandler(thrown, c);
	}
};

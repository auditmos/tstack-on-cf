import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError, type ErrorCode } from "@/core/errors";
import { logUnhandledError } from "@/core/unhandled-error";

/** Headers of a prepared response that describe its old body, not the JSON one sent instead. */
const BODY_HEADERS = new Set(["content-type", "content-length"]);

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

/**
 * An `HTTPException`'s body. A prepared JSON object's fields are kept as sent,
 * except three: `error` is its non-empty `error`, else the exception's message,
 * else the prepared body's text when that is not JSON (`bearerAuth`'s
 * `Unauthorized`), else "Request failed"; `code` is its non-empty `code`, else
 * the status's; `requestId` is always this request's.
 */
async function httpExceptionBody(
	err: HTTPException,
	prepared: Response,
	requestId: string,
): Promise<Record<string, unknown>> {
	// The prepared body shares the exception's stream, so it is read only once.
	const text = await prepared.text();
	const json = parseJson(text);
	const fields = isJsonObject(json) ? json : {};
	const textMessage = json === undefined ? text : "";
	return {
		...fields,
		error: nonEmptyString(fields.error) ?? (err.message || textMessage || "Request failed"),
		code: nonEmptyString(fields.code) ?? codeForStatus(err.status),
		requestId,
	};
}

/**
 * The API's one error renderer, wired as `apiHono.onError`. Every body carries
 * the request's id — the same one `requestId()` sends as `X-Request-Id` and the
 * log line records — so a client's report can be matched to the log.
 *
 * - `AppError` → `{ error, code, field?, requestId }` with its status
 * - `HTTPException` (Hono's own middleware throws these) → `{ error, code, requestId }`
 *   plus a prepared JSON body's other fields, with its status, keeping its
 *   prepared response's headers, e.g. a 401's `WWW-Authenticate`; logged when
 *   its status is 500 or more
 * - anything else → logged, then a generic 500 `{ error, code: "INTERNAL", requestId }`
 *   whose message never leaves the Worker
 *
 * An `AppError` is a deliberate answer, so it is never logged, whatever its status.
 */
export const onErrorHandler: ErrorHandler<{ Bindings: Env }> = async (err, c) => {
	const requestId = c.get("requestId");
	// `-1` is the endpoint's pattern even when a `*` middleware threw.
	const logUnexpected = () =>
		logUnhandledError(err, { requestId, method: c.req.method, route: routePath(c, -1) }, c.env);

	if (err instanceof AppError) {
		const body = {
			error: err.message,
			code: err.code,
			...(err.field ? { field: err.field } : {}),
			requestId,
		};
		return c.json(body, err.status as ContentfulStatusCode);
	}

	if (err instanceof HTTPException) {
		if (err.status >= 500) logUnexpected();
		const prepared = err.getResponse();
		prepared.headers.forEach((value, name) => {
			if (!BODY_HEADERS.has(name)) c.header(name, value);
		});
		return c.json(await httpExceptionBody(err, prepared, requestId), err.status);
	}

	logUnexpected();
	return c.json({ error: "Internal server error", code: "INTERNAL", requestId }, 500);
};

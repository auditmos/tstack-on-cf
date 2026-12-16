import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError, type ErrorCode } from "@/core/errors";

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

/**
 * The API's one error renderer, wired as `apiHono.onError`. Every body carries
 * the request's id — the same one `requestId()` sends as `X-Request-Id` and the
 * log line records — so a client's report can be matched to the log.
 *
 * - `AppError` → `{ error, code, field?, requestId }` with its status
 * - `HTTPException` (Hono's own middleware throws these) → `{ error, requestId }`
 *   with its status, keeping its prepared response's headers, e.g. a 401's
 *   `WWW-Authenticate`
 * - anything else → logged, then a generic 500 whose message never leaves the Worker
 */
export const onErrorHandler: ErrorHandler<{ Bindings: Env }> = async (err, c) => {
	const requestId = c.get("requestId");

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
		const prepared = err.getResponse();
		prepared.headers.forEach((value, name) => {
			if (!BODY_HEADERS.has(name)) c.header(name, value);
		});
		const message = err.message || (await prepared.text()) || "Request failed";
		return c.json({ error: message, code: codeForStatus(err.status), requestId }, err.status);
	}

	// biome-ignore lint/suspicious/noConsole: structured log for unhandled errors surfaces in Workers tail
	console.error(
		JSON.stringify({
			message: "unhandled error",
			error: err.message,
			path: c.req.path,
			requestId,
		}),
	);
	return c.json({ error: "Internal server error", code: "INTERNAL", requestId }, 500);
};

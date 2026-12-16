import { env } from "cloudflare:workers";
import { createSerializationAdapter, isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { AppError, type ErrorCode } from "@/core/errors";
import { logUnhandledError } from "@/core/unhandled-error";

/**
 * The one error boundary of every server function, registered in `src/start.tsx`
 * as global function middleware, so it wraps the handler, the validators and
 * every later middleware:
 *
 * - `AppError` → rethrown with `requestId` set, not logged
 * - `redirect()`, `notFound()`, a `Response` → rethrown unchanged for Start to handle
 * - anything else → logged once by `logUnhandledError`, then replaced by a
 *   500 `INTERNAL` `AppError`, so its message (SQL, credentials) never leaves the Worker
 *
 * `requestId` is the request's `cf-ray`, else a UUID: the same value in the log
 * record and on the error the client gets.
 */
export const serverFnErrors = createMiddleware({ type: "function" }).server(
	async ({ next, method, serverFnMeta }) => {
		// Start's types say the name is always there; the record must not depend on that.
		const where = { method, route: `serverFn:${serverFnMeta?.name ?? "unknown"}` };
		let result: Awaited<ReturnType<typeof next>>;
		try {
			result = await next();
		} catch (error) {
			throw forClient(error, where);
		}
		if (threwFalsy(result)) throw forClient(result.error, where);
		return result;
	},
);

/**
 * Start's chain rethrows only a truthy error (`if (result.error) throw`), so a
 * thrown `null`, `""`, `0`, `false` or `NaN` comes back as the result's
 * `error`. A thrown `undefined` cannot be told from no error at all.
 */
function threwFalsy(result: unknown): result is { error: unknown } {
	return (
		typeof result === "object" && result !== null && "error" in result && result.error !== undefined
	);
}

/** What the client gets for `error`, thrown inside the server function at `where`; logs it when unexpected. */
function forClient(error: unknown, where: { method: string; route: string }): unknown {
	if (isRedirect(error) || isNotFound(error) || error instanceof Response) return error;
	const requestId = getRequestHeader("cf-ray") ?? crypto.randomUUID();
	if (error instanceof AppError) {
		error.requestId = requestId;
		return error;
	}
	logUnhandledError(error, { requestId, ...where }, env);
	const internal = new AppError("Internal server error", "INTERNAL", 500);
	internal.requestId = requestId;
	return internal;
}

/**
 * Carries an `AppError` from a server function to the browser as an `AppError`.
 * Start registers app adapters ahead of the router's own plugins, so this one
 * matches before `ShallowErrorPlugin`, which would keep the message only. The
 * stack stays on the server.
 */
export const appErrorAdapter = createSerializationAdapter({
	key: "AppError",
	test: (value): value is AppError => value instanceof AppError,
	toSerializable: (error) => ({
		message: error.message,
		code: error.code,
		status: error.status,
		field: error.field,
		requestId: error.requestId,
	}),
	fromSerializable: (fields: {
		message: string;
		code: ErrorCode;
		status: number;
		field: string | undefined;
		requestId: string | undefined;
	}) => {
		const error = new AppError(fields.message, fields.code, fields.status, fields.field);
		if (fields.requestId !== undefined) error.requestId = fields.requestId;
		return error;
	},
});

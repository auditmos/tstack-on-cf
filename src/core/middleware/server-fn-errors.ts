import { env } from "cloudflare:workers";
import { createSerializationAdapter, isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { AppError, type ErrorCode, isAnswerableAppError } from "@/core/errors";
import { logUnhandledError } from "@/core/unhandled-error";
import { guardDeferred } from "./guard-deferred";

/**
 * The one error boundary of every server function, registered in `src/start.tsx`
 * as global function middleware, so it wraps the handler, the validators and
 * every later middleware:
 *
 * - `AppError` whose status is an integer from 400 to 599 → rethrown with
 *   `requestId` set, not logged; one with any other status is a wiring
 *   mistake, handled as "anything else" below
 * - `redirect()`, `notFound()`, a `Response` → rethrown unchanged for Start to handle
 * - anything else, a thrown `null`, `""`, `0` or `false` included → logged once
 *   by `logUnhandledError`, then replaced by a 500 `INTERNAL` `AppError`, so its
 *   message (SQL, credentials) never leaves the Worker
 *
 * A failure the handler's value delivers after it returned (a promise that
 * rejects, `undefined` included, an async or sync iterable that throws, a
 * stream that errors) is handled the same way, and so is a getter in it that
 * throws when the boundary reads it (`guardResult`).
 *
 * `requestId` is the request's `cf-ray`, else a UUID drawn once per request:
 * the same value in the log record and on the error the client gets, also when
 * a server function calls another.
 */
export const serverFnErrors = createMiddleware({ type: "function" }).server(
	async ({ next, method, serverFnMeta }) => {
		// Start's types say the name is always there; the record must not depend on that.
		const where = { method, route: `serverFn:${serverFnMeta?.name ?? "unknown"}` };
		let result: Awaited<ReturnType<typeof next>>;
		try {
			result = await next();
		} catch (error) {
			throw forClient(error, where, currentRequestId);
		}
		if (threwFalsy(result)) throw forClient(result.error, where, currentRequestId);
		return guardResult(result, where);
	},
);

/**
 * `result` with its `result`, the handler's value, guarded by `guardDeferred`:
 * a failure it delivers later goes through `forClient` like a throw. The
 * request may be over by then, so its id is read now, when there is something
 * to guard; `guardDeferred` never reports a failure before it returns. A
 * failure of the walk itself (a getter it reads throws) is thrown now, through
 * `forClient`, and a source wrapped before it reports under the same id.
 */
function guardResult<T extends object>(result: T, where: Where): T {
	// Start's types leave it out, but the handler's value is the context's `result`.
	const value = (result as { result?: unknown }).result;
	let requestId = "";
	let guarded: unknown;
	try {
		guarded = guardDeferred(value, (failure) => forClient(failure, where, () => requestId));
	} catch (failure) {
		requestId = currentRequestId();
		throw forClient(failure, where, () => requestId);
	}
	if (guarded === value) return result;
	requestId = currentRequestId();
	return { ...result, result: guarded };
}

/** The server function a record is about: its HTTP method and `serverFn:<name>`. */
interface Where {
	method: string;
	route: string;
}

/**
 * Start's release candidates rethrew only a truthy error, so a thrown `null`,
 * `""`, `0`, `false` or `NaN` came back as the result's `error`. Since 1.169
 * `next()` rejects with any thrown value, `undefined` included, and the `catch`
 * above takes them all: this finds nothing there.
 */
function threwFalsy(result: unknown): result is { error: unknown } {
	return (
		typeof result === "object" && result !== null && "error" in result && result.error !== undefined
	);
}

/**
 * Each request's id, keyed by the request itself: an entry lives only as long
 * as its request, and no two requests share one. Every boundary a request
 * passes through, when a server function calls another, reads the same id, so
 * the one in the log record is the one on the error the client gets.
 */
const requestIds = new WeakMap<Request, string>();

/** The current request's `cf-ray`, else a UUID drawn once for it. */
function currentRequestId(): string {
	const request = getRequest();
	const known = requestIds.get(request);
	if (known !== undefined) return known;
	const id = request.headers.get("cf-ray") ?? crypto.randomUUID();
	requestIds.set(request, id);
	return id;
}

/**
 * What the client gets for `error`, thrown inside the server function at
 * `where` or delivered by its result, under the request id `requestOf` gives;
 * logs it when unexpected.
 */
function forClient(error: unknown, where: Where, requestOf: () => string): unknown {
	if (isRedirect(error) || isNotFound(error) || error instanceof Response) return error;
	const requestId = requestOf();
	if (isAnswerableAppError(error)) {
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

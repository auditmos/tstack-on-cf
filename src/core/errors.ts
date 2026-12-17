/** The core codes of the cross-template error contract (#44): clients branch on these. */
const ERROR_CODES = [
	"VALIDATION",
	"BAD_REQUEST",
	"UNAUTHORIZED",
	"FORBIDDEN",
	"NOT_FOUND",
	"CONFLICT",
	"RATE_LIMITED",
	"INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class AppError extends Error {
	/**
	 * The id the server-function boundary (`serverFnErrors`) logged the request
	 * under, set on every `AppError` that crosses it; the API sends its own in
	 * the response body instead.
	 */
	requestId?: string;

	constructor(
		message: string,
		public code: ErrorCode,
		public status: number = 500,
		public field?: string,
	) {
		super(message);
		this.name = "AppError";
	}
}

/**
 * An `AppError` a boundary answers as it is: one whose status is an integer
 * from 400 to 599, a 5xx included (#44, point 6, 2026-12-17). Any other status
 * (600, 200, 302) is a wiring mistake: `onErrorHandler` and `serverFnErrors`
 * log it and answer the generic 500, as for an `InvariantError`.
 */
export function isAnswerableAppError(error: unknown): error is AppError {
	return (
		error instanceof AppError &&
		Number.isInteger(error.status) &&
		error.status >= 400 &&
		error.status <= 599
	);
}

/**
 * A state that only occurs when the code itself is wrong — a wiring mistake or
 * a broken contract, never something a caller could fix. Deliberately not an
 * `AppError`: the API's error handler sends an `AppError`'s message to the
 * client, while this falls through to the generic 500 and is logged.
 */
export class InvariantError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvariantError";
	}
}

/**
 * A failed call to this app's API, rebuilt on the client from the JSON body
 * `onErrorHandler` sends, so the UI can branch on status, code, and field
 * rather than on a message string. `requestId` is the id the server logged
 * the request under — what a user quotes in a bug report. Build it with
 * `toApiError`.
 */
export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
		public code?: ErrorCode,
		public field?: string,
		public requestId?: string,
	) {
		super(message);
		this.name = "ApiError";
	}
}

/**
 * What a service in `src/hono/services/` returns: its data, or the `AppError`
 * for a failure the caller is expected to handle (not found, conflict). Putting
 * those failures in the return type keeps them visible in the signature;
 * anything unexpected still throws.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

/**
 * The data of a successful `Result`, or its `AppError` thrown, so a handler
 * never writes error JSON itself and `onErrorHandler` stays the API's one
 * error renderer.
 */
export function unwrap<T>(result: Result<T>): T {
	if (!result.ok) throw result.error;
	return result.data;
}

export function isUniqueViolation(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const cause = error.cause;
	if (cause instanceof Error) {
		const pgCode = (cause as Error & { code?: string }).code;
		if (pgCode === "23505") return true;
	}
	return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isErrorCode(value: unknown): value is ErrorCode {
	return ERROR_CODES.some((code) => code === value);
}

/**
 * Turns a non-OK response into an `ApiError`. The body is read defensively: a
 * gateway answering before the Worker may send HTML or nothing at all, and then
 * `fallback` becomes the message while the real status is kept. The request id
 * comes from the body, else from the `X-Request-Id` header, which every
 * response the Worker's API sends carries: every error body the API writes,
 * a 404 for an unknown route included, holds it, but a body that is not JSON
 * (one a proxy replaced, keeping the headers) still leaves the header.
 */
export async function toApiError(res: Response, fallback: string): Promise<ApiError> {
	const body: unknown = await res.json().catch(() => null);
	const fields = isRecord(body) ? body : {};
	const message = typeof fields.error === "string" && fields.error ? fields.error : fallback;
	const code = isErrorCode(fields.code) ? fields.code : undefined;
	const field = typeof fields.field === "string" ? fields.field : undefined;
	const requestId =
		typeof fields.requestId === "string"
			? fields.requestId
			: (res.headers.get("X-Request-Id") ?? undefined);
	return new ApiError(message, res.status, code, field, requestId);
}

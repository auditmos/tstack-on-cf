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

function describeError(error: unknown): ErrorRecord {
	if (!(error instanceof Error)) return { name: "NonError", message: String(error) };
	return {
		name: error.name,
		message: error.message,
		...(error.stack ? { stack: error.stack } : {}),
	};
}

/**
 * Writes the one log record of an unexpected error (#44, point 6), once, as a
 * JSON string. It carries the correlation id, the method and the matched route
 * pattern, never the URL, headers or body.
 */
export function logUnhandledError(
	error: unknown,
	context: UnhandledErrorContext,
	_env: unknown,
): void {
	const record = {
		message: "unhandled_error",
		requestId: context.requestId,
		method: context.method,
		route: context.route,
		error: describeError(error),
	};
	// biome-ignore lint/suspicious/noConsole: this function is the log pipeline
	console.error(JSON.stringify(record));
}

import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { appErrorAdapter, serverFnErrors } from "@/core/middleware/server-fn-errors";

declare module "@tanstack/react-start" {
	interface Register {
		server: {
			requestContext: {
				fromFetch: boolean;
			};
		};
	}
}

// Start registers this itself only in an app without a start file. Here, a server
// function takes calls from any other site unless it is in `requestMiddleware`.
const sameOriginServerFns = createCsrfMiddleware({
	filter: ({ handlerType }) => handlerType === "serverFn",
});

export const startInstance = createStart(() => {
	return {
		defaultSsr: true,
		requestMiddleware: [sameOriginServerFns],
		// Every server function's error boundary, and the adapter that brings its AppError to the client whole.
		functionMiddleware: [serverFnErrors],
		serializationAdapters: [appErrorAdapter],
	};
});

startInstance.createMiddleware().server(({ next }) => {
	return next({
		context: {
			fromStartInstanceMw: true,
		},
	});
});

import { createStart } from "@tanstack/react-start";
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

export const startInstance = createStart(() => {
	return {
		defaultSsr: true,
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

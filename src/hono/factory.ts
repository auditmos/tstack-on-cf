import { Hono, type MiddlewareHandler } from "hono";

/** Middleware that can be attached to an endpoint built by {@link createHono}. */
export type ApiMiddleware = MiddlewareHandler<{ Bindings: Env }>;

/**
 * Builds a Hono endpoint typed against the Worker's `Env` bindings.
 *
 * ## Authentication seam
 *
 * Every middleware passed here runs on `*` before any handler the endpoint
 * registers, so this is where an endpoint's authentication attaches — it is
 * only as protected as the factory call that built it. Server functions never
 * reach Hono and need a check of their own.
 *
 * ```ts
 * const requireApiKey: ApiMiddleware = async (c, next) => {
 *   if (c.req.header("authorization") !== `Bearer ${c.env.API_TOKEN}`) {
 *     throw new AppError("Unauthorized", "UNAUTHORIZED", 401);
 *   }
 *   await next();
 * };
 *
 * const clientsEndpoint = createHono(requireApiKey);
 * ```
 *
 * This template ships **no** middleware attached: the demo API is deliberately
 * public unauthenticated CRUD, and a token check here would be mistaken for
 * something production-grade. See the README's "Security posture" section for
 * what to do before deploying.
 */
export const createHono = (...middleware: ApiMiddleware[]) => {
	const endpoint = new Hono<{ Bindings: Env }>();
	for (const handler of middleware) {
		endpoint.use("*", handler);
	}
	return endpoint;
};

import { requestId } from "hono/request-id";
import { AppError } from "@/core/errors";
import clientsEndpoint from "@/hono/api/clients";
import healthEndpoint from "@/hono/api/health";
import { createHono } from "./factory";
import { catchNonError, onErrorHandler } from "./middleware/error-handler";

// A caller's own well-formed X-Request-Id wins; otherwise Cloudflare's ray id,
// so one id finds the request in both this Worker's logs and the edge's.
// `catchNonError` hands `onErrorHandler` a thrown non-Error, which Hono's
// `onError` never gets. It goes after the middlewares that only add headers
// (`requestId()`, secure headers, CORS), so its 500 carries their headers, and
// ahead of every other middleware and route. There is no header middleware
// besides `requestId()` yet: add one between the two, anything else after.
export const apiHono = createHono(
	requestId({ generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID() }),
	catchNonError,
).basePath("/api");

apiHono.onError(onErrorHandler);
// Every 404 Hono answers itself (no route, a wrong method, a trailing slash, a
// handler's `c.notFound()`) is the contract's error body. Never the URL: an
// error body does not echo it.
apiHono.notFound((c) => onErrorHandler(new AppError("Not Found", "NOT_FOUND", 404), c));

apiHono.route("/health", healthEndpoint);
apiHono.route("/clients", clientsEndpoint);

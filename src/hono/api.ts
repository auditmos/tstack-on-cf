import { requestId } from "hono/request-id";
import clientsEndpoint from "@/hono/api/clients";
import healthEndpoint from "@/hono/api/health";
import { createHono } from "./factory";
import { onErrorHandler } from "./middleware/error-handler";

// A caller's own well-formed X-Request-Id wins; otherwise Cloudflare's ray id,
// so one id finds the request in both this Worker's logs and the edge's.
export const apiHono = createHono(
	requestId({ generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID() }),
).basePath("/api");

apiHono.onError(onErrorHandler);

apiHono.route("/health", healthEndpoint);
apiHono.route("/clients", clientsEndpoint);

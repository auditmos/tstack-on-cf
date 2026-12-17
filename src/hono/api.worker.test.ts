import { SELF } from "cloudflare:test";
import { HTTPException } from "hono/http-exception";
import { apiHono } from "./api";

/**
 * An `HTTPException`'s prepared headers over a real request through the Worker
 * entry, in workerd (#54): its cookies arrive as separate `Set-Cookie` lines,
 * and a prepared `Content-Encoding` does not reach the JSON answer, which
 * workerd would otherwise send as if it were compressed.
 */

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/worker-prepared-cookies", (c) => {
		c.header("Set-Cookie", "ctx=0", { append: true });
		const headers = new Headers();
		headers.append("Set-Cookie", "a=1");
		headers.append("Set-Cookie", "b=2");
		throw new HTTPException(401, { res: new Response("Unauthorized", { status: 401, headers }) });
	});
	apiHono.get("/test/worker-prepared-gzip", () => {
		throw new HTTPException(429, {
			res: Response.json(
				{ error: "slow down", code: "RATE_LIMITED" },
				{ status: 429, headers: { "Content-Encoding": "gzip" } },
			),
		});
	});
});

describe("an HTTPException's prepared headers in the Workers runtime", () => {
	it("keeps two prepared cookies beside the context's", async () => {
		const res = await SELF.fetch("https://example.com/api/test/worker-prepared-cookies");

		expect(res.status).toBe(401);
		expect(res.headers.getSetCookie()).toEqual(["ctx=0", "a=1", "b=2"]);
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: res.headers.get("x-request-id"),
		});
	});

	it("answers JSON that parses when the prepared response declared Content-Encoding: gzip", async () => {
		const res = await SELF.fetch("https://example.com/api/test/worker-prepared-gzip");

		expect(res.status).toBe(429);
		expect(JSON.parse(await res.text())).toEqual({
			error: "slow down",
			code: "RATE_LIMITED",
			requestId: res.headers.get("x-request-id"),
		});
		expect(res.headers.get("content-encoding")).toBeNull();
		expect(res.headers.get("content-type")).toBe("application/json");
	});
});

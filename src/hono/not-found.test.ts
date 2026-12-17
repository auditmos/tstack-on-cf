import { vi } from "vitest";
import { apiHono } from "./api";
import { createHono } from "./factory";

/**
 * Every 404 `apiHono` answers is the contract's error body (#53): an unmatched
 * path, a wrong method, a trailing slash, and a handler's `c.notFound()` all
 * answer `{ error: "Not Found", code: "NOT_FOUND", requestId }` as JSON, with
 * the `requestId` the response's `X-Request-Id` carries, and log nothing.
 * Not covered here: paths outside `/api`, which the Worker hands to the
 * application (`src/server.worker.test.ts`).
 */

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/missing", (c) => c.notFound());
	const endpoint = createHono();
	endpoint.get("/:id", (c) => c.notFound());
	apiHono.route("/test/endpoint-missing", endpoint);
});

const NOT_FOUND_REQUESTS: [form: string, method: string, path: string][] = [
	["the bare prefix", "GET", "/api"],
	["the bare prefix", "GET", "/api/"],
	["an unknown path", "GET", "/api/nope"],
	["an unknown path", "POST", "/api/nope"],
	["too many segments", "GET", "/api/clients/a/b"],
	["a wrong method", "PATCH", "/api/clients"],
	["a wrong method", "DELETE", "/api/health/live"],
	["a trailing slash", "GET", "/api/health/live/"],
	["a preflight", "OPTIONS", "/api/nope"],
	["c.notFound() in a handler on apiHono", "GET", "/api/test/missing"],
	["c.notFound() in a mounted endpoint's handler", "GET", "/api/test/endpoint-missing/1"],
];

interface Sent {
	res: Response;
	/** The arguments of every `console.error` call made while the request ran. */
	logs: unknown[][];
}

async function send(method: string, path: string, headers?: Record<string, string>): Promise<Sent> {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const res = await apiHono.request(path, { method, headers });
		return { res, logs: errorSpy.mock.calls };
	} finally {
		errorSpy.mockRestore();
	}
}

describe("apiHono not found", () => {
	it.each(NOT_FOUND_REQUESTS)(
		"answers %s (%s %s) with the contract's 404 body",
		async (_form, method, path) => {
			const { res } = await send(method, path);

			expect(res.status).toBe(404);
			expect(res.headers.get("content-type")).toBe("application/json");
			const requestId = res.headers.get("x-request-id");
			expect(requestId).toMatch(/^[\w-]+$/);
			expect(await res.json()).toStrictEqual({ error: "Not Found", code: "NOT_FOUND", requestId });
		},
	);

	// Hono answers HEAD by dispatching GET and dropping the body, so the GET's
	// status and headers are what a HEAD gets.
	it("answers HEAD on an unknown path with 404, the JSON content type and an empty body", async () => {
		const { res } = await send("HEAD", "/api/nope");

		expect(res.status).toBe(404);
		expect(res.headers.get("content-type")).toBe("application/json");
		expect(await res.text()).toBe("");
	});

	// A 404 is a deliberate answer, an AppError, so it is never logged.
	it.each([...NOT_FOUND_REQUESTS, ["an unknown path", "HEAD", "/api/nope"]])(
		"does not log %s (%s %s)",
		async (_form, method, path) => {
			const { res, logs } = await send(method, path);

			expect(res.status).toBe(404);
			expect(logs).toEqual([]);
		},
	);

	it.each(NOT_FOUND_REQUESTS)(
		"sends a caller's well-formed X-Request-Id back in the body for %s (%s %s)",
		async (_form, method, path) => {
			const { res } = await send(method, path, { "x-request-id": "trace-404" });

			expect(res.headers.get("x-request-id")).toBe("trace-404");
			expect(await res.json()).toStrictEqual({
				error: "Not Found",
				code: "NOT_FOUND",
				requestId: "trace-404",
			});
		},
	);
});

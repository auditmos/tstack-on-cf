import { bearerAuth } from "hono/bearer-auth";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { vi } from "vitest";
import { AppError } from "@/core/errors";
import { apiHono } from "./api";
import { createHono } from "./factory";

interface PreparedCase {
	name: string;
	/** Built when the route runs: a prepared response's body can be read once. */
	exception: () => HTTPException;
	status: number;
	/** The expected body, without `requestId`. */
	body: Record<string, unknown>;
}

/**
 * An HTTPException's body (#45): `error` is the prepared JSON body's non-empty
 * `error`, else `err.message`, else a non-JSON body's non-empty text, else the
 * status text (`http-exception-body.test.ts`). `code` is the prepared JSON
 * body's non-empty `code`, else the status's code. A prepared JSON object's
 * other fields are kept.
 */
const PREPARED_CASES: PreparedCase[] = [
	{
		name: "keeps a prepared JSON body's error, code, and other fields",
		exception: () =>
			new HTTPException(429, {
				res: Response.json(
					{ error: "slow down", code: "RATE_LIMITED", retryAfter: 60 },
					{ status: 429 },
				),
			}),
		status: 429,
		body: { error: "slow down", code: "RATE_LIMITED", retryAfter: 60 },
	},
	{
		name: "a prepared body's own code wins over the status table, even one outside the core codes",
		exception: () =>
			new HTTPException(403, {
				res: Response.json(
					{ error: "Account not approved", code: "NOT_APPROVED" },
					{ status: 403 },
				),
			}),
		status: 403,
		body: { error: "Account not approved", code: "NOT_APPROVED" },
	},
	{
		name: "keeps a prepared body's field as sent",
		exception: () =>
			new HTTPException(400, {
				res: Response.json({ error: "taken", code: "CONFLICT", field: "email" }, { status: 400 }),
			}),
		status: 400,
		body: { error: "taken", code: "CONFLICT", field: "email" },
	},
	{
		name: "a prepared JSON error wins over the exception's message",
		exception: () =>
			new HTTPException(429, { message: "m", res: Response.json({ error: "slow down" }) }),
		status: 429,
		body: { error: "slow down", code: "RATE_LIMITED" },
	},
	{
		name: "an empty prepared JSON error falls back to the message",
		exception: () => new HTTPException(403, { message: "m", res: Response.json({ error: "" }) }),
		status: 403,
		body: { error: "m", code: "FORBIDDEN" },
	},
	{
		name: "a non-string prepared JSON error falls back to the message",
		exception: () => new HTTPException(403, { message: "m", res: Response.json({ error: 42 }) }),
		status: 403,
		body: { error: "m", code: "FORBIDDEN" },
	},
	{
		name: "a prepared JSON body without error falls back to the message, keeping its fields",
		exception: () => new HTTPException(409, { message: "m", res: Response.json({ detail: "d" }) }),
		status: 409,
		body: { error: "m", code: "CONFLICT", detail: "d" },
	},
	{
		name: "a JSON body with an empty error and no message answers the status text, not the JSON text",
		exception: () => new HTTPException(403, { res: Response.json({ error: "" }) }),
		status: 403,
		body: { error: "Forbidden", code: "FORBIDDEN" },
	},
	{
		name: "a JSON object without error and no message answers the status text, keeping its fields",
		exception: () => new HTTPException(409, { res: Response.json({ detail: "d" }) }),
		status: 409,
		body: { error: "Conflict", code: "CONFLICT", detail: "d" },
	},
	{
		name: "a JSON body that is not an object adds no fields and is not used as text",
		exception: () => new HTTPException(400, { res: Response.json([1, 2]) }),
		status: 400,
		body: { error: "Bad Request", code: "VALIDATION" },
	},
	{
		name: "a JSON body sent as text/plain is still read as JSON",
		exception: () => new HTTPException(409, { res: new Response('{"error":"taken"}') }),
		status: 409,
		body: { error: "taken", code: "CONFLICT" },
	},
	{
		name: "a plain-text body answers its text when there is no message",
		exception: () => new HTTPException(401, { res: new Response("Token expired") }),
		status: 401,
		body: { error: "Token expired", code: "UNAUTHORIZED" },
	},
	{
		name: "the message wins over a plain-text body",
		exception: () => new HTTPException(401, { message: "m", res: new Response("Unauthorized") }),
		status: 401,
		body: { error: "m", code: "UNAUTHORIZED" },
	},
	{
		name: "an empty prepared body and no message answer the status text",
		exception: () => new HTTPException(404, { res: new Response(null) }),
		status: 404,
		body: { error: "Not Found", code: "NOT_FOUND" },
	},
	{
		name: "no prepared body and no message answer the status text",
		exception: () => new HTTPException(503),
		status: 503,
		body: { error: "Internal server error", code: "INTERNAL" },
	},
	{
		name: "an empty prepared code falls back to the status table",
		exception: () => new HTTPException(403, { res: Response.json({ error: "e", code: "" }) }),
		status: 403,
		body: { error: "e", code: "FORBIDDEN" },
	},
	{
		name: "a non-string prepared code falls back to the status table",
		exception: () => new HTTPException(429, { res: Response.json({ error: "e", code: 7 }) }),
		status: 429,
		body: { error: "e", code: "RATE_LIMITED" },
	},
];

describe("apiHono global error handler", () => {
	beforeAll(() => {
		apiHono.get("/test/app-error", () => {
			throw new AppError("bad input", "VALIDATION", 400, "email");
		});
		apiHono.get("/test/boom", () => {
			throw new Error("internal db secret leaked here");
		});
		apiHono.all("/test/boom-any", () => {
			throw new Error("any method");
		});
		apiHono.get("/test/boom/:id", () => {
			throw new Error("boom by id");
		});
		const guardedBoom = createHono(async () => {
			throw new Error("guard failed");
		});
		guardedBoom.get("/:id", (c) => c.json({ ok: true }));
		apiHono.route("/test/guarded", guardedBoom);
		apiHono.get("/test/leak", () => {
			throw new Error("connect as neon with s3cr3t-pass-123 failed");
		});
		apiHono.get("/test/upstream-down", () => {
			throw new HTTPException(503, { message: "upstream down" });
		});
		apiHono.get("/test/odd-message", () => {
			throw Object.assign(new Error("orig"), { message: ["email must be an email"] });
		});
		apiHono.get("/test/app-error/:status", (c) => {
			throw new AppError("deliberate", "INTERNAL", Number(c.req.param("status")));
		});
		apiHono.get("/test/http-exception", () => {
			throw new HTTPException(403, { message: "forbidden" });
		});
		apiHono.get("/test/http-exception/:status", (c) => {
			const status = Number(c.req.param("status")) as ContentfulStatusCode;
			throw new HTTPException(status, { message: "m" });
		});
		apiHono.get("/test/prepared/:index", (c) => {
			const found = PREPARED_CASES[Number(c.req.param("index"))];
			if (!found) return c.notFound();
			throw found.exception();
		});
		apiHono.get("/test/prepared-spoofed-id", () => {
			throw new HTTPException(403, {
				res: Response.json({ error: "no", requestId: "spoofed" }, { status: 403 }),
			});
		});
		apiHono.get("/test/prepared-headers", () => {
			throw new HTTPException(429, {
				res: new Response("slow down", {
					status: 429,
					headers: { "Content-Type": "text/plain", "Retry-After": "60" },
				}),
			});
		});
		const guarded = createHono(bearerAuth({ token: "secret" }));
		guarded.get("/ping", (c) => c.json({ ok: true }));
		apiHono.route("/test/bearer", guarded);
	});

	it("converts AppError to JSON with status, code, field, and the request id", async () => {
		const res = await apiHono.request("/api/test/app-error");

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "bad input",
			code: "VALIDATION",
			field: "email",
			requestId: res.headers.get("x-request-id"),
		});
	});

	it("renders an HTTPException with its own status and message", async () => {
		const res = await apiHono.request("/api/test/http-exception");

		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({
			error: "forbidden",
			code: "FORBIDDEN",
			requestId: res.headers.get("x-request-id"),
		});
	});

	// The contract's status table (#44, point 2), with the bounds of its two ranges.
	it.each([
		[400, "VALIDATION"],
		[401, "UNAUTHORIZED"],
		[403, "FORBIDDEN"],
		[404, "NOT_FOUND"],
		[409, "CONFLICT"],
		[429, "RATE_LIMITED"],
		[405, "BAD_REQUEST"],
		[402, "BAD_REQUEST"],
		[499, "BAD_REQUEST"],
		[503, "INTERNAL"],
		[500, "INTERNAL"],
		[599, "INTERNAL"],
	] as const)("answers an HTTPException(%i) with code %s", async (status, code) => {
		const res = await apiHono.request(`/api/test/http-exception/${status}`);

		expect(res.status).toBe(status);
		expect(await res.json()).toEqual({
			error: "m",
			code,
			requestId: res.headers.get("x-request-id"),
		});
	});

	it.each(PREPARED_CASES)("$name", async (testCase) => {
		const res = await apiHono.request(`/api/test/prepared/${PREPARED_CASES.indexOf(testCase)}`);

		expect(res.status).toBe(testCase.status);
		expect(await res.json()).toEqual({
			...testCase.body,
			requestId: res.headers.get("x-request-id"),
		});
	});

	it("replaces a requestId in the prepared body with the response's X-Request-Id", async () => {
		const res = await apiHono.request("/api/test/prepared-spoofed-id");
		const body = (await res.json()) as Record<string, unknown>;

		expect(body.requestId).not.toBe("spoofed");
		expect(body.requestId).toBe(res.headers.get("x-request-id"));
	});

	it("keeps a prepared response's headers but answers JSON", async () => {
		const res = await apiHono.request("/api/test/prepared-headers");

		expect(res.headers.get("retry-after")).toBe("60");
		expect(res.headers.get("content-type")).toMatch(/^application\/json/);
		expect(await res.json()).toEqual({
			error: "slow down",
			code: "RATE_LIMITED",
			requestId: res.headers.get("x-request-id"),
		});
	});

	// Hono's own middleware throws HTTPException with a prepared response, and
	// its headers are part of the answer: a 401 must say how to authenticate.
	it("keeps the status, body text, and headers of Hono middleware's HTTPException", async () => {
		const res = await apiHono.request("/api/test/bearer/ping");

		expect(res.status).toBe(401);
		expect(res.headers.get("www-authenticate")).toContain("Bearer");
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: res.headers.get("x-request-id"),
		});
	});

	it("returns generic 500 JSON on unexpected error without leaking stack or message", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await apiHono.request("/api/test/boom");

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId: res.headers.get("x-request-id"),
			});
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("emits a structured JSON log line carrying the request id on unexpected error", async () => {
		const { res, logs } = await requestLogged("/api/test/boom", { method: "GET" });

		expect(parseRecord(logs)).toEqual({
			message: "unhandled_error",
			requestId: res.headers.get("x-request-id"),
			method: "GET",
			route: "/api/test/boom",
			error: {
				name: "Error",
				message: "internal db secret leaked here",
				stack: expect.stringContaining("internal db secret leaked here"),
			},
		});
	});

	it("records the request's own method", async () => {
		const { res, logs } = await requestLogged("/api/test/boom-any", { method: "DELETE" });

		expect(res.status).toBe(500);
		expect(parseRecord(logs).method).toBe("DELETE");
	});

	it("logs the route pattern, never the URL's ids or query", async () => {
		const id = "3f2b8c1e-7a4d-4e6f-9b0a-1c2d3e4f5a6b";
		const { logs } = await requestLogged(`/api/test/boom/${id}?q=1`, { method: "GET" });

		expect(parseRecord(logs).route).toBe("/api/test/boom/:id");
		const raw = logs[0]?.args[0] as string;
		expect(raw).not.toContain(id);
		expect(raw).not.toContain("q=1");
	});

	it("logs the endpoint's pattern, not the middleware's, when a createHono middleware throws", async () => {
		const { logs } = await requestLogged("/api/test/guarded/abc", { method: "GET" });

		expect(parseRecord(logs).route).toBe("/api/test/guarded/:id");
	});

	it("redacts a secret's value from the logged message and stack", async () => {
		const secret = "s3cr3t-pass-123";
		const { logs } = await requestLogged(
			"/api/test/leak",
			{ method: "GET" },
			{ DATABASE_PASSWORD: secret },
		);

		const error = parseRecord(logs).error as { message: string; stack: string };
		expect(error.message).toBe("connect as neon with [redacted] failed");
		expect(error.stack).toContain("connect as neon with [redacted] failed");
		expect(logs[0]?.args[0]).not.toContain(secret);
	});

	it("keeps a secret's value shorter than 8 characters", async () => {
		const { logs } = await requestLogged(
			"/api/test/leak",
			{ method: "GET" },
			{ DATABASE_USERNAME: "neon", DATABASE_PASSWORD: "s3cr3t-pass-123" },
		);

		const error = parseRecord(logs).error as { message: string };
		expect(error.message).toBe("connect as neon with [redacted] failed");
	});

	// An upstream's JSON merged into an Error can make `message` an array.
	it("logs the original error, not the logger's own, when its message is not a string", async () => {
		const { res, logs } = await requestLogged(
			"/api/test/odd-message",
			{ method: "GET" },
			{ DATABASE_PASSWORD: "s3cr3t-pass-123" },
		);

		expect(res.status).toBe(500);
		const record = parseRecord(logs);
		expect(record.route).toBe("/api/test/odd-message");
		expect(record.error).toEqual({
			name: "Error",
			message: "email must be an email",
			stack: expect.any(String),
		});
	});

	it("logs an HTTPException of status 500 or more under its class name", async () => {
		const { res, logs } = await requestLogged("/api/test/upstream-down", { method: "GET" });

		expect(res.status).toBe(503);
		expect(parseRecord(logs)).toEqual({
			message: "unhandled_error",
			requestId: res.headers.get("x-request-id"),
			method: "GET",
			route: "/api/test/upstream-down",
			error: {
				name: "HTTPException",
				message: "upstream down",
				stack: expect.stringContaining("upstream down"),
			},
		});
	});

	// The bound of the logged range: an HTTPException is unexpected from 500 up.
	it.each([500, 503, 599])("logs an HTTPException(%i)", async (status) => {
		const { logs } = await requestLogged(`/api/test/http-exception/${status}`, { method: "GET" });

		expect(parseRecord(logs).route).toBe("/api/test/http-exception/:status");
	});

	it.each([
		["an HTTPException(404)", "/api/test/http-exception/404"],
		["an HTTPException(499)", "/api/test/http-exception/499"],
		["an AppError with status 400", "/api/test/app-error/400"],
		["an AppError with status 500", "/api/test/app-error/500"],
		["an AppError with status 503", "/api/test/app-error/503"],
	])("does not log %s", async (_label, path) => {
		const { logs } = await requestLogged(path, { method: "GET" });

		expect(logs).toEqual([]);
	});
});

interface LoggedCall {
	args: unknown[];
}

/** Sends a request with `console.error` captured, so a test reads what the Worker logged. */
async function requestLogged(
	path: string,
	init: RequestInit,
	env?: Record<string, unknown>,
): Promise<{ res: Response; logs: LoggedCall[] }> {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const res = await apiHono.request(path, init, env);
		return { res, logs: errorSpy.mock.calls.map((args) => ({ args })) };
	} finally {
		errorSpy.mockRestore();
	}
}

/** The one record logged, parsed; fails unless `console.error` got exactly one call with one string. */
function parseRecord(logs: LoggedCall[]): Record<string, unknown> {
	expect(logs).toHaveLength(1);
	const args = logs[0]?.args ?? [];
	expect(args).toHaveLength(1);
	expect(typeof args[0]).toBe("string");
	return JSON.parse(args[0] as string) as Record<string, unknown>;
}

describe("apiHono request id", () => {
	it("sends an X-Request-Id on successful responses too", async () => {
		const res = await apiHono.request("/api/health/live");

		expect(res.status).toBe(200);
		expect(res.headers.get("x-request-id")).toMatch(/^[\w-]+$/);
	});

	it("keeps a well-formed X-Request-Id the caller sent", async () => {
		const res = await apiHono.request("/api/health/live", {
			headers: { "x-request-id": "trace-123" },
		});

		expect(res.headers.get("x-request-id")).toBe("trace-123");
	});

	it("falls back to Cloudflare's cf-ray, so the id matches the edge logs", async () => {
		const res = await apiHono.request("/api/health/live", {
			headers: { "cf-ray": "8f1a2b3c4d5e6f70-WAW" },
		});

		expect(res.headers.get("x-request-id")).toBe("8f1a2b3c4d5e6f70-WAW");
	});

	it("replaces a malformed X-Request-Id rather than echoing it", async () => {
		const res = await apiHono.request("/api/health/live", {
			headers: { "x-request-id": "bad id;<script>" },
		});

		const id = res.headers.get("x-request-id");
		expect(id).not.toBe("bad id;<script>");
		expect(id).toMatch(/^[\w-]+$/);
	});
});

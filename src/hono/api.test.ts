import { bearerAuth } from "hono/bearer-auth";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { vi } from "vitest";
import { AppError } from "@/core/errors";
import { apiHono } from "./api";
import { createHono } from "./factory";

describe("apiHono global error handler", () => {
	beforeAll(() => {
		apiHono.get("/test/app-error", () => {
			throw new AppError("bad input", "VALIDATION", 400, "email");
		});
		apiHono.get("/test/boom", () => {
			throw new Error("internal db secret leaked here");
		});
		apiHono.get("/test/http-exception", () => {
			throw new HTTPException(403, { message: "forbidden" });
		});
		apiHono.get("/test/http-exception/:status", (c) => {
			const status = Number(c.req.param("status")) as ContentfulStatusCode;
			throw new HTTPException(status, { message: "m" });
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
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await apiHono.request("/api/test/boom");

			expect(errorSpy).toHaveBeenCalledTimes(1);
			const logged = errorSpy.mock.calls[0]?.[0];
			expect(typeof logged).toBe("string");
			const parsed = JSON.parse(logged as string) as Record<string, unknown>;
			expect(parsed.message).toBe("unhandled error");
			expect(parsed.error).toBe("internal db secret leaked here");
			expect(parsed.path).toBe("/api/test/boom");
			expect(parsed.requestId).toBe(res.headers.get("x-request-id"));
		} finally {
			errorSpy.mockRestore();
		}
	});
});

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

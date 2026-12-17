import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { vi } from "vitest";
import { apiHono } from "./api";

/**
 * An HTTPException's body, shared by the three Hono templates: with no prepared
 * JSON `error`, no message and no prepared text, `error` is the status text;
 * `field` is the prepared JSON's `field` only when it is a string. The
 * precedence above the status text is in `api.test.ts`.
 */

/** Prepared JSON `field` values, each with whether the body keeps it. */
const FIELD_CASES: { label: string; field: unknown; kept: boolean }[] = [
	{ label: "a dot path", field: "address.zip", kept: true },
	{ label: "an empty string", field: "", kept: true },
	{ label: "a number", field: 42, kept: false },
	{ label: "a boolean", field: true, kept: false },
	{ label: "null", field: null, kept: false },
	{ label: "an array", field: ["email"], kept: false },
	{ label: "an object", field: { path: "email" }, kept: false },
];

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/bare/:status", (c) => {
		throw new HTTPException(Number(c.req.param("status")) as ContentfulStatusCode);
	});
	apiHono.get("/test/field/:index", (c) => {
		const found = FIELD_CASES[Number(c.req.param("index"))];
		if (!found) return c.notFound();
		throw new HTTPException(400, {
			res: Response.json({ error: "bad", field: found.field, detail: "d" }, { status: 400 }),
		});
	});
});

async function send(path: string): Promise<Response> {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		return await apiHono.request(path);
	} finally {
		errorSpy.mockRestore();
	}
}

describe("an HTTPException's error text", () => {
	it.each([
		[400, "Bad Request", "VALIDATION"],
		[401, "Unauthorized", "UNAUTHORIZED"],
		[403, "Forbidden", "FORBIDDEN"],
		[404, "Not Found", "NOT_FOUND"],
		[409, "Conflict", "CONFLICT"],
		[429, "Too Many Requests", "RATE_LIMITED"],
		[402, "Request failed", "BAD_REQUEST"],
		[405, "Request failed", "BAD_REQUEST"],
		[499, "Request failed", "BAD_REQUEST"],
		[500, "Internal server error", "INTERNAL"],
		[503, "Internal server error", "INTERNAL"],
		[599, "Internal server error", "INTERNAL"],
	] as const)("a bare HTTPException(%i) answers %s, code %s", async (status, error, code) => {
		const res = await send(`/api/test/bare/${status}`);

		expect(res.status).toBe(status);
		expect(await res.json()).toStrictEqual({
			error,
			code,
			requestId: res.headers.get("x-request-id"),
		});
	});
});

describe("an HTTPException's field", () => {
	it.each(FIELD_CASES)("a prepared JSON field that is $label: kept $kept", async (testCase) => {
		const res = await send(`/api/test/field/${FIELD_CASES.indexOf(testCase)}`);

		expect(res.status).toBe(400);
		expect(await res.json()).toStrictEqual({
			error: "bad",
			code: "VALIDATION",
			...(testCase.kept ? { field: testCase.field } : {}),
			detail: "d",
			requestId: res.headers.get("x-request-id"),
		});
	});
});

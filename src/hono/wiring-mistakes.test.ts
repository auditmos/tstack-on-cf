import { vi } from "vitest";
import { AppError } from "@/core/errors";
import { apiHono } from "./api";
import { createHono } from "./factory";

/**
 * Errors that mean the code is wrong, not the request (#44, point 6, the
 * owner's decisions of 2026-12-17): each is logged once and answered as the
 * generic 500 `INTERNAL`, like an `InvariantError`.
 */

const SECRET = "s3cr3t-pass-123";

/** Thrown values that are not an `Error`, each with the message its record carries. */
const NON_ERRORS = [
	{ label: "a string", value: "boom", message: "boom" },
	{ label: "a string holding a secret", value: `as ${SECRET}`, message: "as [redacted]" },
	{ label: "an object", value: { sql: "select 1" }, message: "[object Object]" },
	{ label: "null", value: null, message: "null" },
];

/** The value at `index` of {@link NON_ERRORS}, thrown. */
function throwNonError(index: string | undefined): never {
	throw NON_ERRORS[Number(index)]?.value;
}

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/wiring/app-error/:status", (c) => {
		throw new AppError("deliberate", "INTERNAL", Number(c.req.param("status")));
	});
	apiHono.get("/test/wiring/handler/:index", (c) => throwNonError(c.req.param("index")));
	// A `createHono` middleware runs on `*`, where the route's `:index` is not yet read.
	const before = createHono(async (c) => throwNonError(c.req.query("index")));
	before.get("/:id", (c) => c.json({ ok: true }));
	apiHono.route("/test/wiring/before", before);
	const after = createHono(async (c, next) => {
		await next();
		throwNonError(c.req.query("index"));
	});
	after.get("/:id", (c) => c.json({ ok: true }));
	apiHono.route("/test/wiring/after", after);
});

/** What `apiHono` answers for `path`, and every `console.error` call it made. */
async function send(
	path: string,
	env?: Record<string, unknown>,
): Promise<{ res: Response; logs: unknown[][] }> {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const res = await apiHono.request(path, undefined, env);
		return { res, logs: errorSpy.mock.calls.map((args) => [...args]) };
	} finally {
		errorSpy.mockRestore();
	}
}

/** The one record logged, parsed; fails unless there was exactly one call with one string. */
function oneRecord(logs: unknown[][]): Record<string, unknown> {
	expect(logs).toHaveLength(1);
	const [args = []] = logs;
	expect(args).toHaveLength(1);
	return JSON.parse(args[0] as string) as Record<string, unknown>;
}

describe("an AppError whose status is not an integer from 400 to 599", () => {
	it.each(["600", "200", "302", "399", "NaN", "503.5"])(
		"with status %s is logged once and answered as the generic 500",
		async (status) => {
			const { res, logs } = await send(`/api/test/wiring/app-error/${status}`);
			const requestId = res.headers.get("x-request-id");

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId,
			});
			expect(oneRecord(logs)).toEqual({
				message: "unhandled_error",
				requestId,
				method: "GET",
				route: "/api/test/wiring/app-error/:status",
				error: { name: "AppError", message: "deliberate", stack: expect.any(String) },
			});
		},
	);

	// The boundary: an AppError from 400 to 599 is a deliberate answer, a 5xx included.
	it.each([400, 499, 500, 503, 599])(
		"leaves an AppError with status %i its own answer, not logged",
		async (status) => {
			const { res, logs } = await send(`/api/test/wiring/app-error/${status}`);

			expect(res.status).toBe(status);
			expect(await res.json()).toEqual({
				error: "deliberate",
				code: "INTERNAL",
				requestId: res.headers.get("x-request-id"),
			});
			expect(logs).toEqual([]);
		},
	);
});

// Hono hands `onError` only an `Error` (`compose`); anything else used to
// escape `apiHono.fetch`, so Cloudflare answered its own 500 and nothing was logged.
describe("a thrown value that is not an Error", () => {
	const PLACES = [
		{
			place: "a route handler",
			path: "/api/test/wiring/handler/",
			route: "/api/test/wiring/handler/:index",
		},
		{
			place: "a middleware, before next()",
			path: "/api/test/wiring/before/x?index=",
			route: "/api/test/wiring/before/:id",
		},
		{
			place: "a middleware, after next()",
			path: "/api/test/wiring/after/x?index=",
			route: "/api/test/wiring/after/:id",
		},
	];
	const CASES = PLACES.flatMap(({ place, path, route }) =>
		NON_ERRORS.map(({ label, message }, index) => ({
			place,
			label,
			message,
			route,
			path: `${path}${index}`,
		})),
	);

	it.each(CASES)(
		"$label thrown in $place is logged once as a NonError and answered as the JSON 500",
		async ({ path, route, message }) => {
			const { res, logs } = await send(path, { DATABASE_PASSWORD: SECRET });
			const requestId = res.headers.get("x-request-id");

			expect(res.status).toBe(500);
			expect(requestId).toMatch(/^[\w-]+$/);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId,
			});
			expect(oneRecord(logs)).toEqual({
				message: "unhandled_error",
				requestId,
				method: "GET",
				route,
				error: { name: "NonError", message },
			});
		},
	);
});

import { vi } from "vitest";
import { AppError } from "@/core/errors";
import { apiHono } from "./api";

/**
 * Errors that mean the code is wrong, not the request (#44, point 6, the
 * owner's decisions of 2026-12-17): each is logged once and answered as the
 * generic 500 `INTERNAL`, like an `InvariantError`.
 */

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/wiring/app-error/:status", (c) => {
		throw new AppError("deliberate", "INTERNAL", Number(c.req.param("status")));
	});
});

/** What `apiHono` answers for `path`, and every `console.error` call it made. */
async function send(path: string): Promise<{ res: Response; logs: unknown[][] }> {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const res = await apiHono.request(path);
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

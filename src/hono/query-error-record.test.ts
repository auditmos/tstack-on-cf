import { DrizzleQueryError } from "drizzle-orm/errors";
import { vi } from "vitest";
import { apiHono } from "./api";

const PASSWORD = "s3cr3t-pass-123";

// Hono's router takes no route once it has matched a request, so this is
// added before any test sends one.
beforeAll(() => {
	apiHono.get("/test/query-error", () => {
		const cause = Object.assign(new Error(`password ${PASSWORD} rejected`), {
			name: "NeonDbError",
			code: "28P01",
		});
		throw new DrizzleQueryError(
			"select * from clients where email = $1",
			["ada@example.com"],
			cause,
		);
	});
});

// #44, point 6, as amended on 2026-12-17: the record keeps the database's
// reason, which a failed query's own message never holds.
describe("the API's record of a failed query", () => {
	it("carries the cause's reason and SQLSTATE, redacted, and answers the generic 500", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await apiHono.request("/api/test/query-error", undefined, {
				DATABASE_PASSWORD: PASSWORD,
			});

			expect(res.status).toBe(500);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const raw = errorSpy.mock.calls[0]?.[0] as string;
			expect(raw).not.toContain(PASSWORD);
			expect(raw).not.toContain("ada@example.com");
			expect(JSON.parse(raw)).toMatchObject({
				message: "unhandled_error",
				route: "/api/test/query-error",
				error: {
					name: "DrizzleQueryError",
					message: "Failed query: select * from clients where email = $1\nparams: [redacted]",
					cause: { name: "NeonDbError", message: "password [redacted] rejected", code: "28P01" },
				},
			});
		} finally {
			errorSpy.mockRestore();
		}
	});
});

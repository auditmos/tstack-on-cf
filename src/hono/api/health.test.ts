import { vi } from "vitest";
import * as setup from "@/db/setup";
import { apiHono } from "@/hono/api";

describe("GET /api/health/ready", () => {
	it("names the environment and the service its bindings hold", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await apiHono.request(
				"/api/health/ready",
				{},
				{
					CLOUDFLARE_ENV: "test-env",
					SERVICE_NAME: "my-app",
					DATABASE_HOST: "",
					DATABASE_USERNAME: "",
					DATABASE_PASSWORD: "",
				},
			);
			expect(await res.json()).toMatchObject({ env: "test-env", service: "my-app" });
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("logs a database error with the request env's password redacted, raw and encoded", async () => {
		const password = "p/w#s3cr3t-123";
		const getDbSpy = vi.spyOn(setup, "getDb").mockReturnValue({
			execute: () =>
				Promise.reject(
					new Error(`auth ${password} failed: postgres://u:${encodeURIComponent(password)}@db`),
				),
		} as unknown as ReturnType<typeof setup.getDb>);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await apiHono.request(
				"/api/health/ready",
				{},
				{
					CLOUDFLARE_ENV: "dev",
					DATABASE_HOST: "db.test.invalid/testdb?sslmode=require",
					DATABASE_USERNAME: "neondb_owner",
					DATABASE_PASSWORD: password,
				},
			);

			expect(res.status).toBe(503);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const raw = errorSpy.mock.calls[0]?.[0] as string;
			expect(JSON.parse(raw)).toEqual({
				message: "health_check_failed",
				check: "database",
				error: {
					name: "Error",
					message: "auth [redacted] failed: postgres://u:[redacted]@db",
					stack: expect.any(String),
				},
			});
			expect(raw).not.toContain(password);
			expect(raw).not.toContain(encodeURIComponent(password));
		} finally {
			errorSpy.mockRestore();
			getDbSpy.mockRestore();
		}
	});
});

import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { vi } from "vitest";
import { type DatabaseSettings, INVALID_DATABASE_SETTINGS } from "@/db/connection-string";
import { SETTINGS_WITHOUT_VALUE } from "@/db/database-settings.fixture";

// Runs inside workerd, through the deployed entry point — so this fails when
// the dispatch in src/server.ts is wrong, not when a unit test's idea of it is.
describe("Worker entry dispatch", () => {
	it("hands /api/* to the Hono API", async () => {
		const res = await SELF.fetch("https://example.com/api/health/live");

		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ status: "ok" });
		expect(res.headers.get("x-handled-by")).toBeNull();
	});

	// `/apidocs` and `/apinotmine` are the interesting ones: a prefix check
	// written as `startsWith("/api")` sends them to the API, and nothing in the
	// application would ever be reachable again.
	it.each(["/", "/clients", "/apidocs", "/apinotmine"])(
		"hands %s to the application handler",
		async (path) => {
			const res = await SELF.fetch(`https://example.com${path}`);

			expect(res.headers.get("x-handled-by")).toBe("app");
		},
	);

	it("answers an unknown /api path from the API with the contract's 404 body, not from the application", async () => {
		const res = await SELF.fetch("https://example.com/api/nope");

		expect(res.status).toBe(404);
		expect(res.headers.get("x-handled-by")).toBeNull();
		expect(res.headers.get("content-type")).toBe("application/json");
		expect(await res.json()).toStrictEqual({
			error: "Not Found",
			code: "NOT_FOUND",
			requestId: res.headers.get("x-request-id"),
		});
	});
});

const HOST = "db.test.invalid/testdb?sslmode=require";

/** Settings no connection can be made from, each with the credentials that must stay out of the logs. */
const INVALID_SETTINGS = [
	{ label: "an empty host", host: "", username: "neondb_owner", password: "p/w#s3cr3t-123" },
	{
		label: "host bad host/db",
		host: "bad host/db",
		username: "neondb_owner",
		password: "p/w#s3cr3t-123",
	},
	{ label: "an empty username", host: HOST, username: "", password: "p/w#s3cr3t-123" },
	{ label: "an empty password", host: HOST, username: "neondb_owner", password: "" },
	{ label: "a lone surrogate", host: HOST, username: "neondb_owner", password: "\uD800-secret123" },
	// Shorter than the 8 characters redaction needs: only keeping it out of the message protects it.
	{
		label: "password pw1 and host bad host/db",
		host: "bad host/db",
		username: "neondb_owner",
		password: "pw1",
	},
	{ label: "password pw1 and an empty host", host: "", username: "neondb_owner", password: "pw1" },
	{
		label: "a host neon() rejects",
		host: "db%zz.test.invalid/testdb",
		username: "neondb_owner",
		password: "p/w#1",
	},
	// #51, round 2: a secret never set is `undefined` here, whatever `Env` says.
	...SETTINGS_WITHOUT_VALUE.map(({ label, settings }) => ({ label, ...settings })),
];

/** Every way a credential could appear in a log line: raw, percent-encoded, or JSON-escaped. */
function leaked(text: string, value: string | undefined): boolean {
	if (!value) return false;
	const forms = [value, JSON.stringify(value).slice(1, -1)];
	try {
		forms.push(encodeURIComponent(value));
	} catch {
		// A lone surrogate has no encoded form.
	}
	return forms.some((form) => text.includes(form));
}

/**
 * One request through the Worker entry, in a module graph no earlier request
 * initialised, with every console line it wrote.
 */
async function requestWith(
	path: string,
	settings: DatabaseSettings,
): Promise<{ res: Response; lines: string[] }> {
	vi.resetModules();
	const { default: worker } = await import("@/server");
	const spies = (["error", "warn", "log", "info"] as const).map((method) =>
		vi.spyOn(console, method).mockImplementation(() => {}),
	);
	try {
		const ctx = createExecutionContext();
		const res = await worker.fetch(
			new Request(`https://example.com${path}`),
			{
				...env,
				DATABASE_HOST: settings.host,
				DATABASE_USERNAME: settings.username,
				DATABASE_PASSWORD: settings.password,
			} as Env,
			ctx,
		);
		await waitOnExecutionContext(ctx);
		const lines = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(" ")));
		return { res, lines };
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
}

describe("Worker entry with database settings that make no connection", () => {
	it.each(INVALID_SETTINGS)("answers /api/health/live with 200 for $label", async (settings) => {
		const { res } = await requestWith("/api/health/live", settings);

		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ status: "ok" });
	});

	it.each(INVALID_SETTINGS)(
		"answers /api/clients with the generic 500 and one clean record for $label",
		async (settings) => {
			const { res, lines } = await requestWith("/api/clients", settings);

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId: expect.any(String),
			});
			const records = lines.filter((line) => line.includes('"unhandled_error"'));
			expect(records).toHaveLength(1);
			expect(JSON.parse(records[0] ?? "")).toMatchObject({
				message: "unhandled_error",
				error: { name: "InvariantError", message: INVALID_DATABASE_SETTINGS },
			});
			for (const line of lines) {
				expect(leaked(line, settings.password)).toBe(false);
				expect(leaked(line, settings.username)).toBe(false);
			}
		},
	);

	it.each(INVALID_SETTINGS)(
		"answers /api/health/ready with 503 and one clean log line for $label",
		async (settings) => {
			const { res, lines } = await requestWith("/api/health/ready", settings);

			expect(res.status).toBe(503);
			expect(await res.json()).toMatchObject({ database: "disconnected" });
			expect(lines).toHaveLength(1);
			expect(JSON.parse(lines[0] ?? "")).toEqual({
				message: "health_check_failed",
				check: "database",
				error: {
					name: "InvariantError",
					message: INVALID_DATABASE_SETTINGS,
					stack: expect.stringContaining(INVALID_DATABASE_SETTINGS),
				},
			});
			expect(leaked(lines[0] ?? "", settings.password)).toBe(false);
			expect(leaked(lines[0] ?? "", settings.username)).toBe(false);
		},
	);
});

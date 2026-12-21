import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import { appErrorAdapter, serverFnErrors } from "@/core/middleware/server-fn-errors";
import { startInstance } from "./start";

// Server-only modules `serverFnErrors` imports; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => new Request("https://app.test/"),
}));

const PAGE = "https://app.test/";

/** The status the registered request middleware answers `headers` with, or "handled" when all let it through. */
async function answerTo(
	headers: Record<string, string>,
	handlerType: "serverFn" | "router" = "serverFn",
): Promise<number | "handled"> {
	const { requestMiddleware = [] } = await startInstance.getOptions();
	const request = new Request(`${PAGE}_serverFn/fn-id`, { headers });
	for (const middleware of requestMiddleware) {
		const server = middleware.options.server as unknown as (context: object) => unknown;
		const passed = { passed: true };
		const answer = await server({ request, handlerType, next: () => passed });
		if (answer instanceof Response) return answer.status;
		expect(answer).toBe(passed);
	}
	return "handled";
}

describe("startInstance", () => {
	it("registers the server-function error boundary and the AppError adapter, keeping defaultSsr", async () => {
		const options = await startInstance.getOptions();
		expect(options.functionMiddleware).toContain(serverFnErrors);
		expect(options.serializationAdapters).toContain(appErrorAdapter);
		expect(options.defaultSsr).toBe(true);
	});

	// Start protects server functions itself only in an app without a start file.
	it.each([
		["the app's own page", { "sec-fetch-site": "same-origin" }],
		["the app's own page, by Origin", { origin: "https://app.test" }],
		["the app's own page, by Referer", { referer: `${PAGE}clients` }],
	])("lets a server function answer %s", async (_caller, headers) => {
		expect(await answerTo(headers)).toBe("handled");
	});

	it.each([
		["another site", { "sec-fetch-site": "cross-site" }],
		["another subdomain", { "sec-fetch-site": "same-site" }],
		["the address bar", { "sec-fetch-site": "none" }],
		["another site, by Origin", { origin: "https://evil.test" }],
		["another site, by Referer", { referer: "https://app.test.evil.test/" }],
		["a caller that does not say", {}],
	])("refuses a server function call from %s with a 403", async (_caller, headers) => {
		expect(await answerTo(headers)).toBe(403);
	});

	it("opens a page linked from another site", async () => {
		expect(await answerTo({ "sec-fetch-site": "cross-site" }, "router")).toBe("handled");
	});

	it("is the only start file: there is no src/start.ts beside src/start.tsx", () => {
		expect(existsSync(resolve(__dirname, "start.tsx"))).toBe(true);
		expect(existsSync(resolve(__dirname, "start.ts"))).toBe(false);
	});
});

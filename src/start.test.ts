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

describe("startInstance", () => {
	it("registers the server-function error boundary and the AppError adapter, keeping defaultSsr", async () => {
		const options = await startInstance.getOptions();
		expect(options.functionMiddleware).toContain(serverFnErrors);
		expect(options.serializationAdapters).toContain(appErrorAdapter);
		expect(options.defaultSsr).toBe(true);
	});

	it("is the only start file: there is no src/start.ts beside src/start.tsx", () => {
		expect(existsSync(resolve(__dirname, "start.tsx"))).toBe(true);
		expect(existsSync(resolve(__dirname, "start.ts"))).toBe(false);
	});
});

import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer as createListener } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, resolveConfig } from "vite";
import { devPort } from "./dev-port.ts";

describe("devPort", () => {
	it.each([
		{ value: undefined, port: 3000 },
		{ value: "3111", port: 3111 },
		{ value: "", port: 3000 },
		{ value: "abc", port: 3000 },
		{ value: "0", port: 3000 },
	])("PORT $value serves on $port", ({ value, port }) => {
		expect(devPort(value)).toBe(port);
	});
});

/** The `server` and `preview` blocks of vite.config.ts, evaluated with this `PORT`. */
async function portSettings(port: string | undefined) {
	vi.stubEnv("PORT", port);
	vi.resetModules();
	const { server, preview } = (await import("../vite.config.ts")).default;
	return { server, preview };
}

describe("vite.config.ts", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each([
		{ value: undefined, port: 3000 },
		{ value: "3111", port: 3111 },
	])("serves on $port with PORT $value", async ({ value, port }) => {
		expect((await portSettings(value)).server?.port).toBe(port);
	});

	it("keeps the preview on 4173, whatever PORT says", async () => {
		const settings = await portSettings("3111");
		const { preview } = await resolveConfig({ ...settings, configFile: false }, "serve");
		// Vite's preview falls back to 4173 when no port is set.
		expect(preview.port ?? 4173).toBe(4173);
	});

	// Only the port settings, in an empty folder: the whole config refuses to start
	// beside a dev server that is already running in this checkout.
	it("fails on a taken port instead of moving to another", async () => {
		const root = mkdtempSync(join(tmpdir(), "dev-port-"));
		const listener = createListener().listen(0, "localhost");
		await once(listener, "listening");
		const { port } = listener.address() as AddressInfo;
		const settings = await portSettings(String(port));
		const vite = await createServer({ ...settings, configFile: false, logLevel: "silent", root });
		try {
			await expect(vite.listen()).rejects.toThrow(`Port ${port} is already in use`);
			expect(vite.httpServer?.listening).toBe(false);
		} finally {
			await vite.close();
			listener.close();
			rmSync(root, { recursive: true });
		}
	});
});

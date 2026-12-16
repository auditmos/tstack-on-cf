import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Calling a server function needs Start's request context, which Node tests
 * lack; what `serverFnErrors` does with a database error is tested in
 * `src/core/middleware/server-fn-errors.test.ts`. This pins that `listClients`
 * leaves its errors to that boundary.
 */
describe("listClients", () => {
	it("has no try/catch and no console call of its own", () => {
		const source = readFileSync(resolve(__dirname, "client-functions.ts"), "utf8");
		expect(source).toContain("export const listClients = createServerFn(");
		expect(source).not.toMatch(/\btry\s*\{/);
		expect(source).not.toMatch(/\bcatch\b/);
		expect(source).not.toMatch(/\bconsole\./);
	});
});

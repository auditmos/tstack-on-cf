import { readFileSync } from "node:fs";
import { glob } from "node:fs/promises";
import { resolve } from "node:path";

const SRC_ROOT = resolve(__dirname, "..");
// Components and routes too: TanStack Start renders them on the server, and the
// root `errorComponent` runs there for a loader that fails during SSR.
const SERVER_GLOBS = [
	"core/**/*.ts",
	"hono/**/*.ts",
	"db/**/*.ts",
	"server.ts",
	"components/**/*.{ts,tsx}",
	"routes/**/*.{ts,tsx}",
];
const CONSOLE_CALL = /console\.(log|error|warn|info|debug)\([^)]*\)/g;

async function listServerFiles(): Promise<string[]> {
	const files: string[] = [];
	for (const pattern of SERVER_GLOBS) {
		for await (const file of glob(pattern, { cwd: SRC_ROOT })) {
			if (!/\.test\.tsx?$/.test(file)) files.push(file);
		}
	}
	return files;
}

function findOffenders(file: string): string[] {
	const src = readFileSync(resolve(SRC_ROOT, file), "utf8");
	const calls = src.match(CONSOLE_CALL) ?? [];
	return calls.filter((c) => !c.includes("JSON.stringify")).map((c) => `${file}: ${c}`);
}

describe("server-side console calls are structured JSON", () => {
	it("scans components and routes, which render on the server", async () => {
		const files = await listServerFiles();

		expect(files).toContain("components/default-catch-boundary.tsx");
		expect(files).toContain("routes/__root.tsx");
		expect(files).not.toContain("components/default-catch-boundary.test.tsx");
	});

	it("every console.log/error/warn/info/debug call wraps payload in JSON.stringify", async () => {
		const files = await listServerFiles();
		const offenders = files.flatMap(findOffenders);
		expect(offenders).toEqual([]);
	});
});

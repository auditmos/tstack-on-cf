import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { withSerovalRange } from "./sync-seroval.ts";

const pkg = JSON.parse(readFileSync(resolve(__dirname, "..", "package.json"), "utf8")) as {
	scripts: Record<string, string>;
};

describe("withSerovalRange", () => {
	const manifest =
		'{\n\t"devDependencies": {\n\t\t"seroval": "^1.6.7",\n\t\t"tsx": "^4.23.16"\n\t}\n}\n';

	it("moves seroval to the given range and leaves the rest as it was", () => {
		expect(withSerovalRange(manifest, "^1.9.10")).toBe(manifest.replace("^1.6.7", "^1.9.10"));
	});

	it("returns the same text when seroval is already on the range", () => {
		expect(withSerovalRange(manifest, "^1.6.7")).toBe(manifest);
	});

	it("keeps a range holding a replacement pattern as written", () => {
		expect(withSerovalRange(manifest, "$1")).toContain('"seroval": "$1"');
	});

	it("says so when the manifest names no seroval", () => {
		expect(withSerovalRange('{\n\t"devDependencies": {}\n}\n', "^1.9.10")).toBeUndefined();
	});
});

// The range comes from the router-core just installed, and the second copy
// only goes once pnpm resolves the manifest again.
describe("deps:sync", () => {
	it("syncs seroval, then installs", () => {
		expect(pkg.scripts["deps:sync"]).toBe(
			"tsx scripts/sync-seroval.ts && pnpm install --no-frozen-lockfile",
		);
	});
});

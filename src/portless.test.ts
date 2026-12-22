import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");

describe("portless in package.json", () => {
	const pkg = JSON.parse(read("package.json")) as {
		scripts: Record<string, string>;
		devDependencies: Record<string, string>;
	};

	// A port on the command line beats the config, so the URL would not reach the app.
	it("leaves the dev port to vite.config.ts", () => {
		expect(pkg.scripts.dev).toBe("vite dev");
	});

	it("runs in dev:portless and in no other script", () => {
		const using = Object.entries(pkg.scripts).filter(([, command]) => /portless/.test(command));
		expect(using).toEqual([["dev:portless", "portless run"]]);
	});

	it("is pinned to the exact version the lockfile resolves", () => {
		expect(pkg.devDependencies.portless).toBe("0.19.0");
		expect(read("pnpm-lock.yaml")).toMatch(
			/\n {6}portless:\n {8}specifier: 0\.19\.0\n {8}version: 0\.19\.0\n/,
		);
	});
});

it("no file in .github mentions portless", () => {
	const files = readdirSync(resolve(ROOT, ".github"), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => resolve(entry.parentPath, entry.name));
	expect(files.length).toBeGreaterThan(0);
	expect(files.filter((file) => /portless/i.test(readFileSync(file, "utf8")))).toEqual([]);
});

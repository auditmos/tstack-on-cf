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

/** The section under this heading, up to the next heading outside a code block. */
function section(file: string, heading: string): string {
	const markdown = read(file).replace(/```[\s\S]*?```/g, "");
	return markdown.split(/\n(?=#{1,6} )/).find((s) => s.startsWith(`${heading}\n`)) ?? "";
}

describe.each([
	{ file: "README.md", heading: "### Named local URLs" },
	{ file: "AGENTS.md", heading: "### Named local URLs" },
])("$file on dev:portless", ({ file, heading }) => {
	const text = section(file, heading);

	it.each([
		["the script", /`pnpm dev:portless`/],
		["the URL", /`https:\/\/<name>\.localhost`/],
		["the worktree URL", /`https:\/\/<branch>\.<name>\.localhost`/],
		["the first run's sudo prompt", /first run[^.]*`sudo`/i],
		["the first run's certificate authority", /first run[^.]*certificate authority/i],
		["the bypass", /`PORTLESS=0 pnpm dev:portless`/],
		["the undo", /`pnpm exec portless clean`/],
	])("documents %s", (_what, pattern) => {
		expect(text).toMatch(pattern);
	});

	it("never spells the URL with the template's own name", () => {
		expect(read(file)).not.toMatch(/tstack-on-cf\.localhost/);
	});
});

it("README says how a linked worktree gets its secrets files", () => {
	const text = section("README.md", "### Named local URLs");
	expect(text).toMatch(/linked worktree does not get the gitignored secrets files/i);
	expect(text).toMatch(/`pnpm install` and `pnpm run init-project`/);
	expect(text).toMatch(/copy them from the main checkout/i);
});

it("no file in .github mentions portless", () => {
	const files = readdirSync(resolve(ROOT, ".github"), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => resolve(entry.parentPath, entry.name));
	expect(files.length).toBeGreaterThan(0);
	expect(files.filter((file) => /portless/i.test(readFileSync(file, "utf8")))).toEqual([]);
});

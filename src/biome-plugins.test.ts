import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const BIOME = join(ROOT, "node_modules/.bin/biome");

// The `.grit` plugins once only rewrote matches to nothing and never reported,
// so lint passed `throw new Error` and `.then()` for months. A green lint proves
// nothing about a plugin; a probe it must flag does.
//
// Probes run against copies of biome.json and .biome-plugins in a scratch
// directory: plugins are scoped by path, and a probe written into src/ would be
// read by the tests that scan the source tree.
let sandbox = "";

beforeAll(() => {
	sandbox = mkdtempSync(join(tmpdir(), "biome-plugins-"));
	cpSync(join(ROOT, "biome.json"), join(sandbox, "biome.json"));
	cpSync(join(ROOT, ".biome-plugins"), join(sandbox, ".biome-plugins"), { recursive: true });
});

afterAll(() => {
	rmSync(sandbox, { recursive: true, force: true });
});

type Diagnostic = { category: string; severity: string; message: string };
type Report = { diagnostics: Diagnostic[] };

function lint(relPath: string, source: string): Diagnostic[] {
	const file = join(sandbox, relPath);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, source);
	const result = spawnSync(BIOME, ["lint", "--reporter=json", relPath], {
		cwd: sandbox,
		encoding: "utf8",
		timeout: 30_000,
		killSignal: "SIGKILL",
	});
	return (JSON.parse(result.stdout) as Report).diagnostics;
}

function pluginMessages(relPath: string, source: string): string[] {
	return lint(relPath, source)
		.filter((d) => d.category === "plugin")
		.map((d) => d.message);
}

const RAW_THROW = `export function probe(): never {
	throw new Error("boom");
}
`;

const THEN_CHAIN = `export const probe = (p: Promise<number>) => p.then((n) => n + 1);
`;

const JSON_RESPONSE = `import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (!c.req.header("authorization")) return c.json({ error: "Unauthorized" }, 401);
	if (c.req.header("x-block")) return c.json({ error: "Blocked" });
	await next();
};
`;

describe("no-raw-throw plugin", () => {
	it("rejects a bare Error thrown in src/", () => {
		expect(pluginMessages("src/core/probe.ts", RAW_THROW)).toEqual([
			expect.stringMatching(/named class/),
		]);
	});

	it.each([
		["src/core/probe.test.ts", "tests throw to simulate failures"],
		["scripts/probe.ts", "scripts are not app code"],
	])("leaves %s alone (%s)", (relPath) => {
		expect(pluginMessages(relPath, RAW_THROW)).toEqual([]);
	});
});

describe("no-then-chains plugin", () => {
	it.each(["src/core/probe.ts", "src/core/probe.test.ts", "scripts/probe.ts"])(
		"rejects a .then() chain in %s",
		(relPath) => {
			expect(pluginMessages(relPath, THEN_CHAIN)).toEqual([expect.stringMatching(/await/)]);
		},
	);
});

describe("no-middleware-json-response plugin", () => {
	it("rejects middleware that writes its own JSON response", () => {
		const messages = pluginMessages("src/hono/middleware/probe.ts", JSON_RESPONSE);

		expect(messages).toHaveLength(2);
		for (const message of messages) expect(message).toMatch(/onErrorHandler/);
	});

	it.each([
		["src/hono/middleware/error-handler.ts", "it writes every error body"],
		["src/hono/middleware/probe.test.ts", "tests build their own apps"],
		["src/hono/api/probe.ts", "handlers answer with JSON"],
	])("leaves %s alone (%s)", (relPath) => {
		expect(pluginMessages(relPath, JSON_RESPONSE)).toEqual([]);
	});
});

const NO_TS_IGNORE = "lint/suspicious/noTsIgnore";

const TS_IGNORE = "// @ts-ignore\nexport const probe = 1;\n";
const TS_IGNORE_BLOCK = "/* @ts-ignore */\nexport const probe = 1;\n";

// `general.md` says lint rejects `@ts-ignore`; Biome's `recommended` preset only
// warns, and warnings exit 0. Each path is a place biome.json overrides rules.
// The positions the rule misses (a JSX child, the end of a line) fail
// src/ts-ignore.test.ts instead.
describe("noTsIgnore rule", () => {
	it("is an error at the top level of biome.json and in no override", () => {
		const config = JSON.parse(readFileSync(join(ROOT, "biome.json"), "utf8")) as {
			linter: { rules: { suspicious: Record<string, unknown> } };
			overrides: unknown[];
		};

		expect(config.linter.rules.suspicious.noTsIgnore).toBe("error");
		expect(JSON.stringify(config.overrides)).not.toContain("noTsIgnore");
	});

	it.each([
		["// @ts-ignore", "src/core/probe.ts", TS_IGNORE],
		["/* @ts-ignore */", "src/core/probe.ts", TS_IGNORE_BLOCK],
		["// @ts-ignore", "src/core/probe.test.ts", TS_IGNORE],
		["// @ts-ignore", "scripts/probe.ts", TS_IGNORE],
		["// @ts-ignore", "src/components/probe.tsx", TS_IGNORE],
	])("rejects %s in %s", (_form, relPath, source) => {
		const diagnostics = lint(relPath, source).map(({ category, severity }) => ({
			category,
			severity,
		}));

		expect(diagnostics).toEqual([{ category: NO_TS_IGNORE, severity: "error" }]);
	});

	it("leaves // @ts-expect-error alone in src/core/probe.ts", () => {
		const source = '// @ts-expect-error\nexport const probe: number = "x";\n';

		expect(lint("src/core/probe.ts", source).filter((d) => d.category === NO_TS_IGNORE)).toEqual(
			[],
		);
	});
});

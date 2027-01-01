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
//
// Starting Biome costs far more than linting a probe, so the tests register
// their probes while they are collected and one run lints them all.
let sandbox = "";

const probes = new Map<string, string>();
const reported = new Map<string, Diagnostic[]>();

beforeAll(() => {
	sandbox = mkdtempSync(join(tmpdir(), "biome-plugins-"));
	cpSync(join(ROOT, "biome.json"), join(sandbox, "biome.json"));
	cpSync(join(ROOT, ".biome-plugins"), join(sandbox, ".biome-plugins"), { recursive: true });
	for (const [path, source] of probes) {
		const file = join(sandbox, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, source);
	}
	const { stdout } = spawnSync(
		BIOME,
		["lint", "--reporter=json", "--max-diagnostics=none", ...probes.keys()],
		{ cwd: sandbox, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" },
	);
	const { summary, diagnostics } = JSON.parse(stdout) as Report;
	// A probe Biome skipped would read as one it found nothing wrong with.
	expect(summary.unchanged).toBe(probes.size);
	expect(summary.diagnosticsNotPrinted).toBe(0);
	for (const diagnostic of diagnostics) {
		const { path } = diagnostic.location;
		expect(probes.has(path)).toBe(true);
		reported.set(path, [...(reported.get(path) ?? []), diagnostic]);
	}
});

afterAll(() => {
	rmSync(sandbox, { recursive: true, force: true });
});

type Diagnostic = {
	category: string;
	severity: string;
	message: string;
	location: { path: string };
};
type Report = {
	summary: { unchanged: number; diagnosticsNotPrinted: number };
	diagnostics: Diagnostic[];
};

/**
 * Registers a probe and returns what Biome reported on it, for a test to call.
 * A path named `probe` gets a number (`probe-7.test.ts`), which no glob in
 * biome.json tells apart; any other path is one biome.json names exactly.
 */
function lint(relPath: string, source: string): () => Diagnostic[] {
	const path = relPath.replace(/\/probe\./, `/probe-${probes.size}.`);
	if (probes.has(path)) throw new Error(`Two probes at ${path}`);
	probes.set(path, source);
	return () => reported.get(path) ?? [];
}

function pluginMessages(relPath: string, source: string): () => string[] {
	const diagnostics = lint(relPath, source);
	return () =>
		diagnostics()
			.filter((d) => d.category === "plugin")
			.map((d) => d.message);
}

/** `it.each` rows that keep their title's argument first and add the probe's messages. */
function withMessages<T>(
	rows: readonly T[],
	relPath: string,
	source: (row: T) => string,
): [T, () => string[]][] {
	return rows.map((row) => [row, pluginMessages(relPath, source(row))]);
}

/** The same for rows of a path and the reason it is exempt. */
function atPaths(
	rows: readonly [path: string, reason: string][],
	source: string,
): [string, string, () => string[]][] {
	return rows.map(([path, reason]) => [path, reason, pluginMessages(path, source)]);
}

/** `statement` inside a function, so every form parses where a throw can stand. */
const inFunction = (statement: string) => `export function probe(e: unknown): void {
	if (e) ${statement}
}
`;

const RAW_THROW = inFunction('throw new Error("boom");');

// Every form no-raw-throw covers (#44, point 9, as of 2026-12-17).
const RAW_THROWS = [
	'throw new Error("x");',
	"throw new Error();",
	'throw new Error("x", { cause: e });',
	'throw Error("x");',
	"throw Error();",
	"throw new Error;",
	'throw new TypeError("x");',
	'throw new RangeError("x");',
	'throw new SyntaxError("x");',
	'throw new ReferenceError("x");',
	'throw new EvalError("x");',
	'throw new URIError("x");',
	'throw new AggregateError([], "x");',
	// The class reached through the global object (2026-12-17).
	'throw new globalThis.Error("b");',
	'throw globalThis.TypeError("c");',
	"throw new self.RangeError();",
	"throw new globalThis.Error;",
	'throw new window.AggregateError([], "x");',
];

const ALLOWED_THROWS = [
	'throw new AppError("x", "INTERNAL", 500);',
	'throw new InvariantError("x");',
	'throw new HTTPException(429, { res: Response.json({ error: "x" }) });',
	"throw e;",
	'throw new foo.Error("x");',
	'throw new globalThis.Other("x");',
];

const THEN_CHAIN = `export const probe = (p: Promise<number>) => p.then((n) => n + 1);
`;

const ERROR_SUBCLASS = "export class ProbeError extends Error {}\n";

// Every form no-error-subclass covers: a class built on `Error`, a built-in
// subclass, or one of the template's own error classes.
const ERROR_SUBCLASSES = [
	"class A extends Error {}",
	"export class A extends Error {}",
	"class A extends TypeError {}",
	"class A extends AggregateError {}",
	"class A extends AppError {}",
	"class A extends InvariantError {}",
	'class A extends ApiError { constructor() { super("x", 500); } }',
	"class A extends HTTPException {}",
	"abstract class A extends Error {}",
	"export default class extends Error {}",
	"export const A = class extends Error {};",
	"export const A = class Named extends RangeError {};",
	// The class reached through the global object (2026-12-17).
	"class A extends globalThis.Error {}",
	"class A extends self.TypeError {}",
	"export abstract class A<T> extends globalThis.Error { abstract value: T; }",
	"export const A = class extends self.Error {};",
	"export const A = class Named extends globalThis.RangeError {};",
];

const ALLOWED_CLASSES = [
	"export class A {}",
	"export class A extends Base {}",
	"export class A extends ns.Error {}",
	"export class A extends ErrorLike {}",
	"export interface A extends Error { code: string }",
	"export function f<T extends Error>(t: T): T { return t; }",
];

const JSON_RESPONSE = `import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (!c.req.header("authorization")) return c.json({ error: "Unauthorized" }, 401);
	if (c.req.header("x-block")) return c.json({ error: "Blocked" });
	await next();
};
`;

/** A middleware answering with `call` through its context. */
const middlewareReturning = (call: string) => `import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (c.req.header("x-block")) return ${call};
	await next();
};
`;

// Every response a middleware can write through its context.
const CONTEXT_RESPONSES = [
	'c.json({ error: "x" }, 401)',
	'c.text("x", 401)',
	"c.body(null, 401)",
	'c.html("<p>x</p>", 401)',
	'c.newResponse("x", 401)',
];

// A throttled request's 429: the prepared `res` is a `Response`, never written
// through the context, so `onErrorHandler` still answers (hono-on-cf's rate limiter).
const PREPARED_RESPONSE = `import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

function limited(retryAfter: number): Response {
	return Response.json({ error: "Too many requests", retryAfter }, { status: 429 });
}

export const probe: MiddlewareHandler = async (c, next) => {
	const body = await c.req.json();
	c.header("X-Probe", String(body));
	if (c.req.header("x-block")) throw new HTTPException(429, { res: limited(60) });
	await next();
};
`;

const HONO_TYPES = `import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
`;

// A middleware is a function of two parameters, the context first, whatever
// the context is named (#44, point 9, as amended on 2026-12-17); it answers
// through its context or returns a `Response` it built itself. A context named
// `c` is reported in any function, one parameter or two.
const OTHER_RESPONSES = [
	{
		form: "c.json() in a one-parameter middleware",
		source: `export const probe = async (c: Context) => c.json({ error: "x" }, 401);`,
	},
	{
		form: "c.text() returned by a one-parameter helper",
		source: `export const deny = (c: Context) => {
	return c.text("x", 401);
};`,
	},
	{
		form: "ctx.json() in an arrow whose context is ctx",
		source: `export const probe = async (ctx, next) => {
	if (ctx.req.header("x-block")) return ctx.json({ error: "x" }, 401);
	await next();
};`,
	},
	{
		form: "context.text() in a function whose context is context: Context",
		source: `export async function probe(context: Context, next: Next) {
	if (context.req.header("x-block")) return context.text("x", 401);
	await next();
}`,
	},
	{
		form: "c.json() in an arrow typed (c: Context, next: Next)",
		source: `export const probe = async (c: Context, next: Next) => {
	if (c.req.header("x-block")) return c.json({ error: "x" }, 401);
	await next();
};`,
	},
	{
		form: "c.json() in a sync arrow",
		source: `export const probe = (c: Context, next: Next) => {
	if (c.req.header("x-block")) return c.json({ error: "x" }, 401);
	return next();
};`,
	},
	{
		form: "c.body() in a sync function",
		source: `export function probe(c: Context, next: Next) {
	if (c.req.header("x-block")) return c.body(null, 401);
	return next();
}`,
	},
	{
		form: "a returned new Response(…)",
		source: middlewareReturning('new Response("x", { status: 401 })'),
	},
	{ form: "a returned new Response", source: middlewareReturning("new Response") },
	{
		form: "a returned Response.json(…)",
		source: middlewareReturning('Response.json({ error: "x" }, { status: 401 })'),
	},
];

const ALLOWED_MIDDLEWARE = [
	{
		form: "ctx.req.json() and r.json() on a fetched response",
		source: `export const probe = async (ctx: Context, next: Next) => {
	const body = await ctx.req.json();
	const r = await fetch("https://example.com");
	ctx.set("probe", String(body) + String(await r.json()));
	await next();
};`,
	},
	{
		form: "a one-parameter helper returning Response.json(…)",
		source: `export function limited(retryAfter: number): Response {
	return Response.json({ error: "x", retryAfter }, { status: 429 });
}`,
	},
	{
		form: "an HTTPException's res built in a two-parameter middleware",
		source: `export const probe = async (c: Context, next: Next) => {
	if (c.req.header("x-block")) {
		throw new HTTPException(429, { res: Response.json({ error: "x" }, { status: 429 }) });
	}
	await next();
};`,
	},
	{
		form: "c.header() and c.res.headers.set()",
		source: `export const probe = async (c: Context, next: Next) => {
	await next();
	c.header("X-Probe", "1");
	c.res.headers.set("X-Other", "2");
};`,
	},
];

describe("no-raw-throw plugin", () => {
	it.each(withMessages(RAW_THROWS, "src/core/probe.ts", inFunction))(
		"rejects %s in src/",
		(_statement, messages) => {
			expect(messages()).toEqual([expect.stringMatching(/named class/)]);
		},
	);

	it.each(withMessages(ALLOWED_THROWS, "src/core/probe.ts", inFunction))(
		"leaves %s alone",
		(_statement, messages) => {
			expect(messages()).toEqual([]);
		},
	);

	it.each(
		atPaths(
			[
				["src/core/probe.test.ts", "tests throw to simulate failures"],
				["src/core/probe.fixture.ts", "test helpers are not app code"],
				["scripts/probe.ts", "scripts are not app code"],
			],
			RAW_THROW,
		),
	)("leaves %s alone (%s)", (_path, _reason, messages) => {
		expect(messages()).toEqual([]);
	});
});

describe("no-error-subclass plugin", () => {
	it.each(withMessages(ERROR_SUBCLASSES, "src/hono/probe.ts", (source) => `${source}\n`))(
		"rejects %s in src/",
		(_source, messages) => {
			expect(messages()).toEqual([expect.stringMatching(/src\/core\/errors\.ts/)]);
		},
	);

	it.each(withMessages(ALLOWED_CLASSES, "src/hono/probe.ts", (source) => `${source}\n`))(
		"leaves %s alone",
		(_source, messages) => {
			expect(messages()).toEqual([]);
		},
	);

	it.each(
		atPaths(
			[
				["src/core/errors.ts", "the errors module defines the classes"],
				["src/core/probe.test.ts", "tests build their own errors"],
				["src/core/probe.fixture.ts", "test helpers are not app code"],
				["scripts/probe.ts", "scripts are not app code"],
			],
			ERROR_SUBCLASS,
		),
	)("leaves %s alone (%s)", (_path, _reason, messages) => {
		expect(messages()).toEqual([]);
	});
});

describe("no-then-chains plugin", () => {
	it.each(
		["src/core/probe.ts", "src/core/probe.test.ts", "scripts/probe.ts"].map(
			(path) => [path, pluginMessages(path, THEN_CHAIN)] as const,
		),
	)("rejects a .then() chain in %s", (_path, messages) => {
		expect(messages()).toEqual([expect.stringMatching(/await/)]);
	});
});

describe("no-middleware-json-response plugin", () => {
	const jsonResponse = pluginMessages("src/hono/middleware/probe.ts", JSON_RESPONSE);
	it("rejects middleware that writes its own JSON response", () => {
		expect(jsonResponse()).toHaveLength(2);
		for (const message of jsonResponse()) expect(message).toMatch(/onErrorHandler/);
	});

	it.each(withMessages(CONTEXT_RESPONSES, "src/hono/middleware/probe.ts", middlewareReturning))(
		"rejects middleware returning %s",
		(_call, messages) => {
			expect(messages()).toEqual([expect.stringMatching(/onErrorHandler/)]);
		},
	);

	it.each(
		OTHER_RESPONSES.map(({ form, source }) => ({
			form,
			messages: pluginMessages("src/hono/middleware/probe.ts", `${HONO_TYPES}${source}\n`),
		})),
	)("rejects $form", ({ messages }) => {
		expect(messages()).toEqual([expect.stringMatching(/onErrorHandler/)]);
	});

	const prepared = pluginMessages("src/hono/middleware/probe.ts", PREPARED_RESPONSE);
	it("leaves a thrown HTTPException's prepared Response alone, and reading the request", () => {
		expect(prepared()).toEqual([]);
	});

	it.each(
		ALLOWED_MIDDLEWARE.map(({ form, source }) => ({
			form,
			messages: pluginMessages("src/hono/middleware/probe.ts", `${HONO_TYPES}${source}\n`),
		})),
	)("leaves $form alone", ({ messages }) => {
		expect(messages()).toEqual([]);
	});

	it.each(
		atPaths(
			[
				["src/hono/middleware/error-handler.ts", "it writes every error body"],
				["src/hono/middleware/probe.test.ts", "tests build their own apps"],
				["src/hono/api/probe.ts", "handlers answer with JSON"],
			],
			JSON_RESPONSE,
		),
	)("leaves %s alone (%s)", (_path, _reason, messages) => {
		expect(messages()).toEqual([]);
	});
});

const NO_CONSOLE = "lint/suspicious/noConsole";

const CONSOLE_CALL = "export const probe = (e: unknown) => console.error(e);\n";

// `noConsole` is an error in app source (#44, point 9): a raw `console.error(err)`
// once passed CI as a warning. Only a deliberate log line carries a `biome-ignore`.
describe("noConsole rule", () => {
	it.each(
		["src/core/probe.ts", "src/components/probe.tsx", "src/routes/probe.tsx"].map(
			(path) => [path, lint(path, CONSOLE_CALL)] as const,
		),
	)("rejects a console call in %s", (_path, diagnostics) => {
		const severities = diagnostics()
			.filter((d) => d.category === NO_CONSOLE)
			.map((d) => d.severity);

		expect(severities).toEqual(["error"]);
	});

	it.each(
		["src/core/probe.test.ts", "src/components/probe.test.tsx", "scripts/probe.ts"].map(
			(path) => [path, lint(path, CONSOLE_CALL)] as const,
		),
	)("leaves a console call in %s alone", (_path, diagnostics) => {
		expect(diagnostics().filter((d) => d.category === NO_CONSOLE)).toEqual([]);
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

	it.each(
		[
			["// @ts-ignore", "src/core/probe.ts", TS_IGNORE],
			["/* @ts-ignore */", "src/core/probe.ts", TS_IGNORE_BLOCK],
			["// @ts-ignore", "src/core/probe.test.ts", TS_IGNORE],
			["// @ts-ignore", "scripts/probe.ts", TS_IGNORE],
			["// @ts-ignore", "src/components/probe.tsx", TS_IGNORE],
		].map(([form = "", path = "", source = ""]) => [form, path, lint(path, source)] as const),
	)("rejects %s in %s", (_form, _path, diagnostics) => {
		const found = diagnostics().map(({ category, severity }) => ({ category, severity }));

		expect(found).toEqual([{ category: NO_TS_IGNORE, severity: "error" }]);
	});

	const expectError = lint(
		"src/core/probe.ts",
		'// @ts-expect-error\nexport const probe: number = "x";\n',
	);
	it("leaves // @ts-expect-error alone in src/core/probe.ts", () => {
		expect(expectError().filter((d) => d.category === NO_TS_IGNORE)).toEqual([]);
	});
});

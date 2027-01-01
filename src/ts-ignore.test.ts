import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(__dirname, "..");
const BIOME = join(ROOT, "node_modules/.bin/biome");

// Biome's noTsIgnore misses comments TypeScript still obeys as `@ts-ignore`: a
// JSX child, the end of a line, a `.d.ts` file. So this test asks Biome which
// files it lints and TypeScript which comments it obeys, and fails on any.

// Both are internal to TypeScript and missing from its types. If an upgrade
// drops `commentDirectives`, the table below fails rather than passing empty.
const internals = ts as unknown as {
	CommentDirectiveType: { Ignore: number };
	getSupportedExtensions(options: ts.CompilerOptions): string[][];
};
const EXTENSIONS = internals.getSupportedExtensions({ allowJs: true }).flat();

type Directive = { range: ts.TextRange; type: number };

/** The files Biome lints under `root`, as `biome lint --verbose` lists them. */
function lintedFiles(root: string): string[] {
	const { stdout } = spawnSync(
		BIOME,
		["lint", "--verbose", "--colors=off", "--max-diagnostics=none", "."],
		{ cwd: root, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" },
	);
	const lines = stdout.split("\n");
	const start = lines.findIndex((line) => line.trim() === "i Files processed:");
	if (start < 0) return [];
	const files: string[] = [];
	for (const line of lines.slice(start + 1)) {
		const item = /^ {2}- (.+)$/.exec(line);
		if (item?.[1]) files.push(item[1]);
		else if (line.trim() !== "") break;
	}
	return files;
}

/** `file:line` of every comment in `files` that TypeScript obeys as `@ts-ignore`. */
function tsIgnores(root: string, files: string[]): string[] {
	return files
		.filter((file) => EXTENSIONS.some((extension) => file.endsWith(extension)))
		.flatMap((file) => {
			const text = readFileSync(join(root, file), "utf8");
			const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
			const { commentDirectives = [] } = source as ts.SourceFile & {
				commentDirectives?: Directive[];
			};
			// TypeScript lists a comment between JSX attributes twice: it rescans them.
			const starts = new Set(
				commentDirectives
					.filter((directive) => directive.type === internals.CommentDirectiveType.Ignore)
					.map((directive) => directive.range.pos),
			);
			return [...starts].map((pos) => {
				const { line } = source.getLineAndCharacterOfPosition(pos);
				return `${file}:${line + 1}`;
			});
		});
}

// What TypeScript 5.9 answers for each form, checked with `commentDirectives`.
const FORMS = [
	{ form: "// @ts-ignore", directive: true },
	{ form: "/* @ts-ignore */", directive: true },
	{ form: "/** @ts-ignore */", directive: true },
	{ form: "//@ts-ignore", directive: true },
	{ form: "/// @ts-ignore", directive: true },
	{ form: "// @ts-ignore: reason", directive: true },
	{ form: "// @ts-ignored", directive: true },
	{ form: "/**\n * @ts-ignore */", directive: true },
	{ form: "/*\n * @ts-ignore\n */", directive: false },
	{ form: "// @TS-IGNORE", directive: false },
	{ form: "// // @ts-ignore", directive: false },
	{ form: "// never write @ts-ignore here", directive: false },
	{ form: "// @ts-expect-error", directive: false },
	{ form: "/* @ts-expect-error */", directive: false },
];

type Position = {
	slug: string;
	comment: boolean;
	jsx?: boolean;
	blockOnly?: boolean;
	source: (c: string) => string;
};

const POSITIONS: Position[] = [
	{ slug: "above", comment: true, source: (c) => `${c}\nexport const probe = 1;\n` },
	{ slug: "eol", comment: true, source: (c) => `export const probe = 1; ${c}\n` },
	{
		slug: "body",
		comment: true,
		source: (c) => `export function probe() { ${c}\n\treturn 1;\n}\n`,
	},
	{ slug: "call", comment: true, source: (c) => `export const probe = String( ${c}\n\t1,\n);\n` },
	{
		slug: "array",
		comment: true,
		source: (c) => `export const probe = [\n\t1, ${c}\n\t2,\n];\n`,
	},
	{ slug: "string", comment: false, source: (c) => `export const probe = ${JSON.stringify(c)};\n` },
	{ slug: "template", comment: false, source: (c) => `export const probe = \`${c}\`;\n` },
	{
		slug: "jsx-child",
		comment: true,
		jsx: true,
		source: (c) =>
			`export const Probe = () => (\n\t<div>\n\t\t{${c}\n\t\t}\n\t\t<p>x</p>\n\t</div>\n);\n`,
	},
	{
		slug: "jsx-child-inline",
		comment: true,
		jsx: true,
		blockOnly: true,
		source: (c) =>
			`export const Probe = () => (\n\t<div>\n\t\t{${c}}\n\t\t<p>x</p>\n\t</div>\n);\n`,
	},
	{
		slug: "jsx-attribute",
		comment: true,
		jsx: true,
		source: (c) => `export const Probe = () => (\n\t<p ${c}\n\t\tid="x"\n\t>\n\t\tx\n\t</p>\n);\n`,
	},
	{
		slug: "jsx-text",
		comment: false,
		jsx: true,
		source: (c) => `export const Probe = () => <p>${c}</p>;\n`,
	},
];

// Every place biome.json treats differently, each file kind TypeScript reads,
// and one directory Biome does not lint.
const PATHS = [
	{ path: "src/core/probe.ts", linted: true },
	{ path: "src/core/probe.test.ts", linted: true },
	{ path: "src/hono/middleware/probe.ts", linted: true },
	{ path: "scripts/probe.ts", linted: true },
	{ path: "probe.d.ts", linted: true },
	{ path: "scripts/probe.mjs", linted: true },
	{ path: "src/components/probe.tsx", linted: true },
	{ path: "src/components/probe.test.tsx", linted: true },
	{ path: "src/components/probe.jsx", linted: true },
	{ path: "src/db/migrations/probe.ts", linted: false },
];

type Probe = { form: string; file: string; source: string; expected: string[] };

const PROBES: Probe[] = FORMS.flatMap(({ form, directive }, f) =>
	POSITIONS.flatMap((position) =>
		PATHS.flatMap(({ path, linted }) => {
			if (position.jsx && !/\.[jt]sx$/.test(path)) return [];
			if (position.blockOnly && !form.startsWith("/*")) return [];
			const file = path.replace("probe", `probe-${f}-${position.slug}`);
			const source = position.source(form);
			const line = source.slice(0, source.indexOf("@ts-ignore")).split("\n").length;
			const flagged = directive && position.comment && linted;
			return [{ form, file, source, expected: flagged ? [`${file}:${line}`] : [] }];
		}),
	),
);

describe("@ts-ignore as TypeScript reads it", () => {
	let sandbox = "";
	let flagged: string[] = [];

	beforeAll(() => {
		sandbox = mkdtempSync(join(tmpdir(), "ts-ignore-"));
		cpSync(join(ROOT, "biome.json"), join(sandbox, "biome.json"));
		cpSync(join(ROOT, ".biome-plugins"), join(sandbox, ".biome-plugins"), { recursive: true });
		for (const probe of PROBES) {
			const file = join(sandbox, probe.file);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, probe.source);
		}
		flagged = tsIgnores(sandbox, lintedFiles(sandbox));
	}, 40_000);

	afterAll(() => {
		rmSync(sandbox, { recursive: true, force: true });
	});

	it.each(FORMS)(
		"is flagged where TypeScript obeys it, in every file Biome lints: %j",
		({ form }) => {
			const probes = PROBES.filter((probe) => probe.form === form);
			const files = new Set(probes.map((probe) => probe.file));
			const actual = flagged.filter((entry) => files.has(entry.slice(0, entry.lastIndexOf(":"))));

			expect(actual.sort()).toEqual(probes.flatMap((probe) => probe.expected).sort());
		},
	);

	// Biome reads the whole repository once here; the limit outlasts the 30 s its child may take.
	it("is absent from every file Biome lints in this repository", () => {
		const files = lintedFiles(ROOT);

		expect(files).toContain("src/ts-ignore.test.ts");
		expect(tsIgnores(ROOT, files)).toEqual([]);
	}, 40_000);
});

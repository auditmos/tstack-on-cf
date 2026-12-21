import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const read = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");

/** Each demo, and what its README section says to delete. A trailing `/` is a whole directory. */
const DEMOS = [
	{
		heading: "Remove these on project start",
		deleted: [
			"src/core/middleware/example-middleware.ts",
			"src/core/functions/example-functions.ts",
			"src/core/functions/example-input.ts",
			"src/components/demo/middleware-demo.tsx",
			"src/components/demo/index.ts",
		],
		knownUser: "src/routes/index.tsx",
	},
	{
		heading: "The clients demo",
		deleted: [
			"src/db/client/",
			"src/hono/api/clients.ts",
			"src/hono/services/client-service.ts",
			"src/core/functions/client-functions.ts",
			"src/components/clients/",
			"src/routes/clients.tsx",
		],
		knownUser: "src/hono/api.ts",
	},
] as const;

const sources = ["src", "scripts"]
	.flatMap((dir) =>
		readdirSync(resolve(ROOT, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)),
	)
	.filter((file) => /\.tsx?$/.test(file) && !file.endsWith("routeTree.gen.ts"));

/** The files `file` imports or mocks from this repository. */
function importsOf(file: string): string[] {
	return [...read(file).matchAll(/"((?:@|\.\.?)\/[^"\n]+)"/g)].flatMap(([, specifier = ""]) => {
		const path = specifier.startsWith("@/")
			? join("src", specifier.slice(2))
			: join(dirname(file), specifier);
		return ["", ".ts", ".tsx", "/index.ts"]
			.map((suffix) => `${path}${suffix}`)
			.filter(
				(found) => existsSync(resolve(ROOT, found)) && statSync(resolve(ROOT, found)).isFile(),
			);
	});
}

function isIn(deleted: readonly string[], file: string): boolean {
	return deleted.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));
}

/** What is left once the demo and the tests beside it are gone. */
function remaining(deleted: readonly string[]): string[] {
	return sources.filter((file) => !isIn(deleted, file.replace(/(\.worker)?\.test(?=\.tsx?$)/, "")));
}

function sectionOf(heading: string): string {
	const sections = read("README.md").split(/\n(?=#{1,6}\s)/);
	return sections.find((s) => new RegExp(`^#{1,6}\\s+${heading}\\b`).test(s)) ?? "";
}

describe.each(DEMOS)("README section '$heading'", ({ heading, deleted, knownUser }) => {
	const section = sectionOf(heading);

	it.each(deleted)("lists %s, which exists", (path) => {
		expect(section).toContain(`\`${path}\``);
		expect(existsSync(resolve(ROOT, path))).toBe(true);
	});

	// A file that still imports a deleted one breaks the build, so a reader who
	// follows the section has to be told about each of them.
	it("names every other file that imports the demo", () => {
		const users = remaining(deleted).filter((file) =>
			importsOf(file).some((imported) => isIn(deleted, imported)),
		);
		expect(users).toContain(knownUser);
		expect(users.filter((file) => !section.includes(`\`${file}\``))).toEqual([]);
	});
});

// A typed link or a route's bundle budget depends on the page without importing it.
it("README section 'The clients demo' names every other file that uses its route", () => {
	const demo = DEMOS[1];
	const users = remaining(demo.deleted).filter(
		(file) => !file.includes(".test.") && read(file).includes('"/clients"'),
	);
	expect(users).not.toEqual([]);
	const section = sectionOf(demo.heading);
	expect(users.filter((file) => !section.includes(`\`${file}\``))).toEqual([]);
});

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const read = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");

/** A section's prose: fenced blocks go first, since a `# comment` in one would read as a heading. */
function section(markdown: string, heading: string): string | undefined {
	return markdown
		.replace(/```[\s\S]*?```/g, "")
		.split(/\n(?=#{1,6}\s)/)
		.find((s) => new RegExp(`^#{1,6}\\s+${heading}\\b`).test(s));
}

// #51: the app encodes the credentials itself, so a value stored encoded as a
// workaround stops working once this ships. Only the docs can warn about that.
describe("README Secrets & Environments section", () => {
	const text = section(read("README.md"), "Secrets & Environments");

	it("says to store secrets as raw values, not percent-encoded", () => {
		expect(text).toMatch(/raw value/i);
		expect(text).toMatch(/never percent-encoded/i);
	});

	it("says to check for an encoded secret before deploying", () => {
		expect(text).toMatch(/before deploying/i);
		expect(text).toMatch(/percent-encoded as a workaround/i);
	});

	it("names the one builder of the connection string, which exists", () => {
		const named = text?.match(/`(src\/db\/[^`]+\.ts)`/)?.[1] ?? "";
		expect(existsSync(resolve(ROOT, named))).toBe(true);
		expect(read(named)).toContain("export function connectionString(");
	});
});

describe.each([".claude/rules/db/neon.md", "docs/decisions/error-handling.md"])(
	"%s on invalid database settings",
	(path) => {
		const text = read(path);

		it("says an invalid setting fails at the first database use, with no value in the error", () => {
			expect(text).toMatch(/first (`getDb\(\)`|database use)/);
			expect(text).toMatch(/hold(s|ing)? no value/);
		});

		it("says each secret is redacted raw and in its encodeURIComponent form", () => {
			expect(text).toMatch(/`encodeURIComponent` form/);
		});
	},
);

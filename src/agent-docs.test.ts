import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "..");

// Claude Code reads AGENTS.md only while no CLAUDE.md sits beside it, so one
// added later would silently replace the instructions every other agent gets.
describe("project instructions", () => {
	it("live in AGENTS.md", () => {
		expect(existsSync(resolve(ROOT, "AGENTS.md"))).toBe(true);
	});

	it.each(["CLAUDE.md", ".claude/CLAUDE.md"])("have no %s to hide them", (path) => {
		expect(existsSync(resolve(ROOT, path))).toBe(false);
	});
});

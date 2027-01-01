import { globSync } from "node:fs";
import { resolve } from "node:path";
import type { TestSpecification, Vitest } from "vitest/node";
import config from "../vitest.config";
import { CPU_SECONDS, MeasuredSequencer, splitByTime } from "./test-sequencer";

const ROOT = resolve(import.meta.dirname, "..");
const TEST_FILES = globSync("{src,scripts}/**/*.test.{ts,tsx}", { cwd: ROOT });

// A file no shard runs is a test CI silently stopped running.
describe("splitByTime", () => {
	it.each([1, 2, 3, 7])("puts every test file in exactly one of %i shards", (count) => {
		const shards = splitByTime(TEST_FILES, count);

		expect(shards).toHaveLength(count);
		expect(shards.flat().sort()).toEqual([...TEST_FILES].sort());
	});

	it("gives each shard job the same split, whatever order it finds the files in", () => {
		expect(splitByTime([...TEST_FILES].reverse(), 2)).toEqual(splitByTime(TEST_FILES, 2));
	});

	it("balances the shards by measured time, not by the number of files", () => {
		const measured = { "slow.test.ts": 9, "b.test.ts": 3, "c.test.ts": 3, "d.test.ts": 2 };
		const files = ["b.test.ts", "c.test.ts", "d.test.ts", "slow.test.ts"];

		expect(splitByTime(files, 2, measured)).toEqual([
			["slow.test.ts"],
			["b.test.ts", "c.test.ts", "d.test.ts"],
		]);
	});

	it("still places a file nobody has measured", () => {
		expect(splitByTime(["src/new.test.ts"], 2).flat()).toEqual(["src/new.test.ts"]);
	});

	it("leaves a shard empty rather than failing when there are more shards than files", () => {
		expect(splitByTime(["src/only.test.ts"], 3)).toEqual([["src/only.test.ts"], [], []]);
	});
});

/** The sequencer as Vitest builds it for `--shard=<index>/<count>`. */
function sequencer(shard?: { index: number; count: number }): MeasuredSequencer {
	return new MeasuredSequencer({ config: { root: ROOT, shard } } as unknown as Vitest);
}

const specs = TEST_FILES.map((file) => ({ moduleId: resolve(ROOT, file) }) as TestSpecification);

describe("MeasuredSequencer", () => {
	it("is the one the suite runs with", () => {
		expect(config.test?.sequence?.sequencer).toBe(MeasuredSequencer);
	});

	it("runs the whole suite across its shards, no file twice", async () => {
		const shards = await Promise.all(
			[1, 2].map((index) => sequencer({ index, count: 2 }).shard(specs)),
		);

		expect(new Set(shards.flat()).size).toBe(specs.length);
		expect(shards.flat()).toHaveLength(specs.length);
	});

	it("runs everything when no shard is asked for", async () => {
		expect(await sequencer().shard(specs)).toEqual(specs);
	});

	it("starts the slowest file first and drops none", async () => {
		const sorted = await sequencer().sort(specs);
		const slowest = Math.max(...Object.values(CPU_SECONDS));

		expect(CPU_SECONDS[TEST_FILES[specs.indexOf(sorted[0] as TestSpecification)] ?? ""]).toBe(
			slowest,
		);
		expect(new Set(sorted)).toEqual(new Set(specs));
	});
});

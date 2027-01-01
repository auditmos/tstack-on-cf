/**
 * Splits the suite into CI shards, and orders it, by measured time.
 *
 * Vitest's own `--shard` splits by a hash of the path, which can put every slow
 * file in one job, and without a cache it runs one project after another, so the
 * slow Workers test starts last and alone.
 */

import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * CPU seconds on GitHub's `ubuntu-latest` of the files that need the most, without
 * the 0.9 s Vitest itself takes. CPU and not elapsed time, because
 * scripts/seed.test.ts runs five processes at once: it looks half as heavy as it
 * is, and slows the files beside it. docs/ci.md says how to measure again. A stale
 * or missing number makes the shards uneven; it never drops a test.
 */
export const CPU_SECONDS: Readonly<Record<string, number>> = {
	"scripts/seed.test.ts": 18.8,
	"src/server.worker.test.ts": 6.9,
	"src/ts-ignore.test.ts": 3.9,
	"src/hono/api/health.worker.test.ts": 2.8,
	"src/hono/api.worker.test.ts": 2.4,
	"scripts/secret-files.test.ts": 2.4,
	"scripts/compat-date.test.ts": 2.4,
	"scripts/init-project.test.ts": 2.1,
	"src/components/default-catch-boundary.test.tsx": 1.6,
	"src/components/clients/clients-page.test.tsx": 1.6,
	"src/components/theme/theme.test.tsx": 1.3,
	"src/components/theme/error-page-theme.test.tsx": 1.3,
};

/** Any other file: the median, mostly the start of its worker. */
const OTHER_SECONDS = 0.5;

type Measured = typeof CPU_SECONDS;

const seconds = (file: string, measured: Measured) => measured[file] ?? OTHER_SECONDS;

/** Slowest first; the name decides a tie, so every shard job computes the same split. */
function slowestFirst(files: readonly string[], measured: Measured): string[] {
	return [...files].sort(
		(a, b) => seconds(b, measured) - seconds(a, measured) || (a < b ? -1 : a > b ? 1 : 0),
	);
}

/** Every file in exactly one of `count` shards: each goes to the shard with the least work. */
export function splitByTime(
	files: readonly string[],
	count: number,
	measured: Measured = CPU_SECONDS,
): string[][] {
	const shards = Array.from({ length: count }, () => ({ files: [] as string[], total: 0 }));
	for (const file of slowestFirst(files, measured)) {
		const least = shards.reduce((a, b) => (b.total < a.total ? b : a));
		least.files.push(file);
		least.total += seconds(file, measured);
	}
	return shards.map((shard) => shard.files);
}

export class MeasuredSequencer extends BaseSequencer {
	#path(spec: TestSpecification): string {
		return relative(this.ctx.config.root, spec.moduleId).replaceAll("\\", "/");
	}

	override async shard(specs: TestSpecification[]): Promise<TestSpecification[]> {
		const { shard } = this.ctx.config;
		if (!shard) return specs;
		const paths = [...new Set(specs.map((spec) => this.#path(spec)))];
		const mine = new Set(splitByTime(paths, shard.count)[shard.index - 1]);
		return specs.filter((spec) => mine.has(this.#path(spec)));
	}

	override async sort(specs: TestSpecification[]): Promise<TestSpecification[]> {
		const order = slowestFirst(
			specs.map((spec) => this.#path(spec)),
			CPU_SECONDS,
		);
		const place = new Map(order.map((path, index) => [path, index]));
		const placeOf = (spec: TestSpecification) => place.get(this.#path(spec)) ?? 0;
		return [...specs].sort((a, b) => placeOf(a) - placeOf(b));
	}
}

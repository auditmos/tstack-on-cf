/**
 * Decides the weekly `compatibilityDate` bump. compat-date.ts does the I/O.
 *
 * workerd refuses to start on a date past its own, so the target is the earlier
 * of today and the newest date the oldest installed workerd supports.
 */

import { InvariantError } from "../src/core/errors";

interface WorkerdPackage {
	version: string;
	path: string;
}

export interface Runtime {
	version: string;
	/** What the workerd package exports as `compatibilityDate`. */
	compatibilityDate: string;
}

interface PlanInput {
	current: string;
	today: string;
	runtimes: readonly Runtime[];
	staleThresholdDays: number;
}

type CompatDatePlan =
	| { kind: "fresh"; current: string; ageDays: number }
	| {
			kind: "bump";
			current: string;
			target: string;
			ageDays: number;
			/** `today`, or the workerd that capped the target. */
			limitedBy: string;
			/** The capped target is itself past the threshold: the runtime needs an update. */
			stillStale: boolean;
	  }
	| {
			kind: "blocked";
			current: string;
			ageDays: number;
			newestSupported: string;
			limitedBy: string;
	  };

const DAY_MS = 86_400_000;
const DATE_LITERAL = /^(\s*compatibilityDate:\s*)"([^"]*)"/gm;

/** Epoch ms of a `YYYY-MM-DD` that names a real calendar day; throws on anything else. */
function dayOf(date: string, what: string): number {
	const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
	// Date.parse rolls 2026-02-30 over to March; the round trip catches it.
	if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
		throw new InvariantError(`${what} is not a YYYY-MM-DD calendar day: ${JSON.stringify(date)}`);
	}
	return ms;
}

/** The one `compatibilityDate` literal in `source`; `file` names it in an error. */
export function readCompatibilityDate(source: string, file: string): string {
	const dates = [...source.matchAll(DATE_LITERAL)].map((match) => match[2]);
	const [date] = dates;
	if (date === undefined || dates.length > 1) {
		throw new InvariantError(
			`${file} has ${dates.length} compatibilityDate string literals, expected 1`,
		);
	}
	dayOf(date, `compatibilityDate in ${file}`);
	return date;
}

/** `source` with its one `compatibilityDate` literal set to `target`. */
export function replaceCompatibilityDate(source: string, target: string, file: string): string {
	readCompatibilityDate(source, file);
	return source.replace(DATE_LITERAL, `$1"${target}"`);
}

function collectWorkerd(node: unknown, found: Map<string, WorkerdPackage>): void {
	if (typeof node !== "object" || node === null) return;
	for (const [key, value] of Object.entries(node)) {
		if (key === "workerd" && typeof value?.version === "string" && typeof value.path === "string") {
			found.set(value.path, { version: value.version, path: value.path });
		}
		collectWorkerd(value, found);
	}
}

/** Every workerd in the output of `pnpm ls workerd --depth 99 --json`, once each. */
export function workerdPackages(pnpmLsJson: string): WorkerdPackage[] {
	let tree: unknown;
	try {
		tree = JSON.parse(pnpmLsJson);
	} catch {
		throw new InvariantError(`pnpm ls printed no JSON: ${pnpmLsJson.slice(0, 200) || "(empty)"}`);
	}

	const found = new Map<string, WorkerdPackage>();
	collectWorkerd(tree, found);
	// "Found none" must not read as "no limit".
	if (found.size === 0) {
		throw new InvariantError("pnpm ls found no workerd in the dependency tree");
	}
	return [...found.values()].sort((a, b) => a.version.localeCompare(b.version));
}

/** Whether to bump `compatibilityDate`, and to what. */
export function planCompatibilityDate(input: PlanInput): CompatDatePlan {
	const { current, today, runtimes, staleThresholdDays } = input;
	// NaN compares false against every age, which would mark every date stale.
	if (!Number.isInteger(staleThresholdDays) || staleThresholdDays < 0) {
		throw new InvariantError(
			`The stale threshold is not a whole number of days: ${staleThresholdDays}`,
		);
	}
	const currentMs = dayOf(current, "compatibilityDate");
	const todayMs = dayOf(today, "today");
	const [oldest] = runtimes
		.map((runtime) => ({
			...runtime,
			ms: dayOf(runtime.compatibilityDate, `workerd ${runtime.version} compatibilityDate`),
		}))
		.sort((a, b) => a.ms - b.ms);
	if (!oldest) throw new InvariantError("There is no workerd to cap the date by");

	const daysOld = (ms: number) => Math.round((todayMs - ms) / DAY_MS);
	const ageDays = daysOld(currentMs);
	if (ageDays <= staleThresholdDays) return { kind: "fresh", current, ageDays };

	const newestSupported = oldest.compatibilityDate;
	const limitedBy = `workerd ${oldest.version}`;
	if (oldest.ms <= currentMs) {
		return { kind: "blocked", current, ageDays, newestSupported, limitedBy };
	}
	if (oldest.ms >= todayMs) {
		return { kind: "bump", current, target: today, ageDays, limitedBy: "today", stillStale: false };
	}
	const stillStale = daysOld(oldest.ms) > staleThresholdDays;
	return { kind: "bump", current, target: newestSupported, ageDays, limitedBy, stillStale };
}

/**
 * Puts `seroval` on the range `@tanstack/router-core` declares.
 *
 * taze leaves seroval alone (taze.config.ts): the tests must run on the copy
 * TanStack Start sends results with, not on the newest. So when a bump moves
 * router-core to a newer seroval, the manifest still names the old range, pnpm
 * installs two copies, and their types no longer match. `pnpm deps:sync` runs
 * this after the bumped packages are installed, then installs again.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const MANIFEST = "package.json";

/** The manifest text with `seroval` on `range`; `undefined` when it names no seroval. */
export function withSerovalRange(manifest: string, range: string): string | undefined {
	const entry = /^(\s*"seroval":\s*")[^"]*(")/m;
	if (!entry.test(manifest)) return undefined;
	return manifest.replace(entry, (_, before: string, after: string) => `${before}${range}${after}`);
}

/** The seroval range the installed router-core declares. */
function routerCoreSerovalRange(): string | undefined {
	const load = createRequire(import.meta.url);
	const fromRouter = createRequire(load.resolve("@tanstack/react-router/package.json"));
	const routerCore = fromRouter("@tanstack/router-core/package.json") as {
		dependencies?: Record<string, string>;
	};
	return routerCore.dependencies?.seroval;
}

function main(): void {
	const range = routerCoreSerovalRange();
	const manifest = readFileSync(MANIFEST, "utf8");
	const synced = range === undefined ? undefined : withSerovalRange(manifest, range);
	if (synced === undefined) {
		console.error("seroval: no range to sync, in router-core or in package.json");
		process.exit(1);
	}
	if (synced === manifest) {
		console.log(`seroval: already on ${range}`);
		return;
	}
	writeFileSync(MANIFEST, synced);
	console.log(`seroval: moved to ${range}, router-core's range`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

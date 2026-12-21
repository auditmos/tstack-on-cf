/** Guards that run in every `vite dev` and `vite build`; see vite.config.ts. */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { secretProblems } from "./secret-files";

/**
 * Every deploy builds first, and Vite runs a build that names no mode as
 * `production`. Only the command line tells that from `--mode production`, so
 * nothing is built for production unless someone typed it.
 */
export const requireMode = {
	name: "require-mode",
	apply: "build",
	config: (_config: object, { mode }: { mode: string }) => {
		const named = /--mode[= ]production(?: |$)/.test(process.argv.join(" "));
		if (mode === "production" && !named) {
			throw new Error("Name the environment to build for: --mode dev, staging or production.");
		}
	},
} satisfies Plugin;

/** The part of Vite's build environment that {@link localSecrets} reads. */
type Environment = {
	name: string;
	config: {
		command: "serve" | "build";
		envDir: string | false;
		logger: { warn: (message: string) => void };
		mode: string;
	};
};

/**
 * Warns about the secrets file of this run. Only a warning: a checkout without a
 * database still starts and builds. `first-deploy:*` is what refuses to go on.
 */
export const localSecrets = {
	name: "local-secrets",
	buildStart(this: { environment: Environment }) {
		const { command, envDir, logger, mode } = this.environment.config;
		// Every environment starts its own build; one of them is enough to warn once.
		if (envDir === false || this.environment.name !== "client") return;
		// The mode's own file replaces `.dev.vars`, which is also what a dev server
		// falls back to. A build for another environment never uploads that one.
		const candidates = [
			`.dev.vars.${mode}`,
			...(command === "serve" || mode === "dev" ? [".dev.vars"] : []),
		];
		const file = candidates.find((name) => existsSync(join(envDir, name)));
		if (!file) return;
		for (const problem of secretProblems(join(envDir, file), mode)) {
			logger.warn(`${file}: ${problem}`);
		}
	},
} satisfies Plugin;

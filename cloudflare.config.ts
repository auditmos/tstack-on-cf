import { bindings, defineConfig } from "cf/config";

// Source of truth for the Worker's secret names. Drives the generated `Env`,
// and makes `cf deploy` fail with a named list when one was never set.
// `SECRET_NAMES` in src/core/unhandled-error.ts and each `.dev.vars*.example`
// must list the same names; `pnpm check:secrets` checks the filled-in files.
const secrets = {
	DATABASE_HOST: bindings.secret(),
	DATABASE_USERNAME: bindings.secret(),
	DATABASE_PASSWORD: bindings.secret(),
};

/** What every deployed Worker shares. A mode adds its name, vars and reachability. */
const shared = {
	compatibilityDate: "2026-11-17",
	compatibilityFlags: ["nodejs_compat"],
	entrypoint: "./src/server.ts",
	observability: {
		enabled: true,
		logs: { headSamplingRate: 1 },
		traces: { enabled: true, headSamplingRate: 0.01 },
	},
	// Smart Placement: off, deliberately. Uncomment to move execution towards
	// the database instead of towards the user — worth it only if a request
	// makes several sequential round trips to a back-end that lives in one
	// place. Read docs/decisions/smart-placement.md first: it says when to
	// enable, and how to tell afterwards whether it helped.
	// placement: { mode: "smart" },
};

// `--mode` picks the Worker. Reachability is stated in each one rather than
// inherited: `workersDev` is the <name>.<subdomain>.workers.dev URL,
// `previewUrls` covers the per-version URLs.
//
// Vite calls a build nobody gave a mode `production` too. This file cannot tell
// the two apart; `requireMode` in scripts/vite-guards.ts can, and refuses it.
export default defineConfig(({ mode }) => {
	switch (mode) {
		// `cf dev` runs as `development`, Vitest as `test`, and commands that
		// build nothing (`cf workers types`) pass no mode at all.
		case undefined:
		case "development":
		case "test":
		case "dev":
			return {
				worker: {
					...shared,
					name: "tanstack-start-app",
					workersDev: true,
					previewUrls: true,
					env: { CLOUDFLARE_ENV: bindings.text("dev"), ...secrets },
				},
			};
		case "staging":
			return {
				worker: {
					...shared,
					name: "tanstack-start-app-staging",
					// Reachable at the workers.dev subdomain, with preview URLs on, so a
					// change can be looked at before it is promoted.
					workersDev: true,
					previewUrls: true,
					// Custom domain — prefer this over a `triggers.fetch()` route: it
					// provisions the DNS record and the certificate for you. See
					// .claude/rules/cloudflare-deployment.md.
					// domains: ["staging.example.com"],
					env: { CLOUDFLARE_ENV: bindings.text("staging"), ...secrets },
				},
			};
		case "production":
			return {
				worker: {
					...shared,
					name: "tanstack-start-app-production",
					// Off, on purpose: the demo API is public unauthenticated CRUD, and a
					// workers.dev URL is guessable. Production is therefore NOT reachable
					// until you fill in the custom domain below — that is the forcing
					// function, not a broken deploy. Flip these to true if you genuinely
					// want the subdomain.
					workersDev: false,
					previewUrls: false,
					// domains: ["app.example.com"],
					env: { CLOUDFLARE_ENV: bindings.text("production"), ...secrets },
				},
			};
		default:
			throw new Error(`No Worker for mode "${mode}". Pass --mode dev, staging or production.`);
	}
});

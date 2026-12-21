import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import config from "../cloudflare.config";

const ROOT = resolve(__dirname, "..");

/** The file as written, comments and all — what a cloner actually reads. */
const source = readFileSync(resolve(ROOT, "cloudflare.config.ts"), "utf8");
const commented = source
	.split("\n")
	.filter((line) => line.trimStart().startsWith("//"))
	.join("\n");

const workerFor = (mode?: string) => config({ mode, isPreview: false }).worker;

/** Each deployed environment, and the `--mode` that selects it. */
const DEPLOYED = [
	{ env: "staging", mode: "staging" },
	{ env: "production", mode: "prod" },
] as const;

const MODES = ["dev", "staging", "prod"] as const;

describe("cloudflare.config.ts", () => {
	it.each(MODES)("declares the database credentials of %s as secrets, not text", (mode) => {
		const { env } = workerFor(mode);
		expect(env.DATABASE_HOST.type).toBe("secret");
		expect(env.DATABASE_USERNAME.type).toBe("secret");
		expect(env.DATABASE_PASSWORD.type).toBe("secret");
	});

	it.each(MODES)("keeps the compatibility date of %s within 90 days", (mode) => {
		const date = new Date(workerFor(mode).compatibilityDate);
		const ageDays = (Date.now() - date.getTime()) / (24 * 60 * 60 * 1000);
		expect(ageDays).toBeLessThan(90);
	});

	it.each(MODES)("enables observability with sampling configured for %s", (mode) => {
		const { observability } = workerFor(mode);
		expect(observability.enabled).toBe(true);
		expect(observability.logs.headSamplingRate).toBeGreaterThan(0);
		expect(observability.traces.enabled).toBe(true);
	});

	it("gives every mode its own Worker name", () => {
		const names = MODES.map((mode) => workerFor(mode).name);
		expect(new Set(names).size).toBe(MODES.length);
	});

	it.each(DEPLOYED)("tells the $env Worker which environment it is", ({ env, mode }) => {
		expect(workerFor(mode).env.CLOUDFLARE_ENV.value).toBe(env);
	});

	// Local dev, the test runtime and commands that build nothing never pass a
	// mode of ours, and each of them means the dev Worker.
	it.each([undefined, "development", "test"])("reads mode %s as dev", (mode) => {
		expect(workerFor(mode)).toEqual(workerFor("dev"));
	});

	// `production` is what Vite calls a build nobody gave a mode. Answering it
	// with any Worker makes a forgotten `--mode` a green deploy of the wrong one.
	it.each(["production", "stagin"])("refuses mode %s instead of picking a Worker", (mode) => {
		expect(() => workerFor(mode)).toThrow(/Pass --mode dev, staging or prod/);
	});

	// Reachability that is inherited from a platform default is reachability a
	// cloner learns about after deploying, which is the wrong time to learn it.
	it.each(MODES)("states where %s is reachable", (mode) => {
		expect(typeof workerFor(mode).workersDev).toBe("boolean");
		expect(typeof workerFor(mode).previewUrls).toBe("boolean");
	});

	// The demo API is public unauthenticated CRUD, so production reachable at a
	// guessable workers.dev URL is the one default worth overriding outright.
	it("keeps production off the workers.dev subdomain", () => {
		expect(workerFor("prod").workersDev).toBe(false);
		expect(workerFor("prod").previewUrls).toBe(false);
	});
});

describe("cloudflare.config.ts routing placeholders", () => {
	// `.claude/rules/cloudflare-deployment.md`: custom domains provision DNS and
	// certificates, `triggers.fetch()` routes need a record to exist first.
	it("offers a custom-domain placeholder per deployed environment", () => {
		expect(commented.match(/^\s*\/\/ domains: \["[^"]+"\],$/gm)).toHaveLength(DEPLOYED.length);
	});

	it.each(MODES)("ships no domain or route nobody cloning this owns for %s", (mode) => {
		expect(workerFor(mode)).not.toHaveProperty("domains");
		expect(workerFor(mode)).not.toHaveProperty("triggers");
	});
});

describe("cloudflare.config.ts Smart Placement", () => {
	it.each(MODES)("ships off for %s", (mode) => {
		expect(workerFor(mode)).not.toHaveProperty("placement");
	});

	it("ships present, so enabling it is uncommenting rather than researching", () => {
		expect(commented).toMatch(/placement: { mode: "smart" }/);
	});

	// Guidance that lives in two places disagrees in one of them eventually.
	it("points at the decision record instead of restating it", () => {
		const referenced = commented.match(/docs\/decisions\/[\w-]+\.md/)?.[0];
		expect(referenced).toBe("docs/decisions/smart-placement.md");
		expect(existsSync(resolve(ROOT, referenced ?? ""))).toBe(true);
	});
});

// The Vite plugin refuses to build from a Wrangler file alone, but ignores one
// that sits beside cloudflare.config.ts: edits to it would change nothing.
describe("Wrangler configuration", () => {
	it.each(["wrangler.jsonc", "wrangler.json", "wrangler.toml"])("%s is gone", (file) => {
		expect(existsSync(resolve(ROOT, file))).toBe(false);
	});
});

describe("package.json deploy scripts", () => {
	const { scripts } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
		scripts: Record<string, string>;
	};

	const SCRIPTS = [
		{ build: "build", deploy: "deploy", mode: "dev" },
		{ build: "build:staging", deploy: "deploy:staging", mode: "staging" },
		{ build: "build:production", deploy: "deploy:production", mode: "prod" },
	];

	it.each(SCRIPTS)("$build builds mode $mode", ({ build, mode }) => {
		expect(scripts[build]).toBe(`vite build --mode ${mode}`);
	});

	// Naming the mode again on the deploy is the check that the output being
	// shipped is this environment's: `cf` refuses a build made in another mode.
	it.each(SCRIPTS)("$deploy ships the build it just made", ({ build, deploy, mode }) => {
		expect(scripts[deploy]).toBe(`pnpm run ${build} && cf deploy --prebuilt --mode ${mode}`);
	});
});

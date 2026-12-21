import { SECRET_NAMES } from "@/core/unhandled-error";
import config from "../cloudflare.config";

/** Names of the secrets a mode's Worker declares. */
function declaredSecrets(mode: string): string[] {
	return Object.entries(config({ mode, isPreview: false }).worker.env)
		.filter(([, binding]) => binding.type === "secret")
		.map(([name]) => name)
		.sort();
}

// The files that hold the values have their own tests: scripts/secret-files.test.ts.
describe("secrets contract", () => {
	// The log redacts only the secrets it knows by name, so a secret added to
	// cloudflare.config.ts but not to SECRET_NAMES would reach the log in clear.
	it.each(["dev", "staging", "production"])("mode %s declares the log's SECRET_NAMES", (mode) => {
		expect(declaredSecrets(mode)).toEqual([...SECRET_NAMES].sort());
	});
});

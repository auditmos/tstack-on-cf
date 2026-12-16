// Imported by relative path from `scripts/seed.ts` and the drizzle configs,
// which run outside the Vite alias: nothing here may import from `@/`.
import { InvariantError } from "../core/errors";

/**
 * The database settings as stored: raw values, never percent-encoded. A secret
 * that was never set is `undefined` at runtime, whatever `Env` says.
 */
export interface DatabaseSettings {
	/** Host, database name and query: `ep-xxx.neon.tech/neondb?sslmode=require`. */
	host: string | undefined;
	username: string | undefined;
	password: string | undefined;
}

/**
 * What any failure to build or open a connection says. It names the settings
 * and holds no value: a library's own message holds the whole string, and
 * redaction skips secrets shorter than 8 characters.
 */
export const INVALID_DATABASE_SETTINGS =
	"Invalid database settings: DATABASE_HOST, DATABASE_USERNAME and DATABASE_PASSWORD do not make a valid connection string.";

/**
 * The Postgres URL for these settings. The username and password are
 * percent-encoded, so every character in them means itself; the host goes in
 * as it is. Throws an {@link InvariantError} with
 * {@link INVALID_DATABASE_SETTINGS}, and no cause, when a setting has no value
 * (empty or unset), a credential cannot be encoded (a lone surrogate) or the
 * result is not a URL.
 */
export function connectionString(
	settings: DatabaseSettings,
	scheme: "postgres" | "postgresql" = "postgres",
): string {
	const url = build(settings, scheme);
	if (url === undefined) throw new InvariantError(INVALID_DATABASE_SETTINGS);
	return url;
}

function build({ host, username, password }: DatabaseSettings, scheme: string): string | undefined {
	if (!host || !username || !password) return undefined;
	let url: string;
	try {
		url = `${scheme}://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}`;
	} catch {
		return undefined;
	}
	return URL.canParse(url) ? url : undefined;
}

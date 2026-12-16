import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { InvariantError } from "@/core/errors";
import {
	connectionString,
	type DatabaseSettings,
	INVALID_DATABASE_SETTINGS,
} from "./connection-string";

// Cached per Worker isolate (not per request), built on the first getDb() —
// see workers-best-practices rule "Do not store request-scoped state in global scope".
let db: ReturnType<typeof drizzle> | undefined;
let settings: DatabaseSettings | undefined;

/**
 * Records the settings the first `getDb()` connects with. Never throws: a
 * request that needs no database must not fail on settings it never uses.
 * Idempotent once a connection exists.
 */
export function initDatabase(config: DatabaseSettings): void {
	if (!db) settings = config;
}

/**
 * The isolate's connection, built on first use. Throws an `InvariantError`
 * naming `initDatabase` when it was never called, and one with
 * `INVALID_DATABASE_SETTINGS` (no value, no cause) when the settings make no
 * connection.
 */
export function getDb(): ReturnType<typeof drizzle> {
	if (db) return db;
	if (!settings) throw new InvariantError("Database not initialized. Call initDatabase() first.");
	db = connect(settings);
	return db;
}

function connect(config: DatabaseSettings): ReturnType<typeof drizzle> {
	const url = connectionString(config);
	try {
		return drizzle(neon(url));
	} catch {
		// neon() rejects some strings `new URL` accepts (`%zz` in the host), and
		// its message is the whole string: replaced, not kept as the cause.
		throw new InvariantError(INVALID_DATABASE_SETTINGS);
	}
}

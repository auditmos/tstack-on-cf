import { InvariantError } from "@/core/errors";
import { connectDatabase, type DatabaseSettings } from "./connection-string";

type Database = ReturnType<typeof connectDatabase>;

// Cached per Worker isolate (not per request), built on the first getDb() —
// see workers-best-practices rule "Do not store request-scoped state in global scope".
let db: Database | undefined;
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
 * The isolate's connection, built on first use with `connectDatabase`. Throws
 * an `InvariantError` naming `initDatabase` when it was never called, and one
 * with `INVALID_DATABASE_SETTINGS` (no value, no cause) when the settings make
 * no connection.
 */
export function getDb(): Database {
	if (db) return db;
	if (!settings) throw new InvariantError("Database not initialized. Call initDatabase() first.");
	db = connectDatabase(settings);
	return db;
}

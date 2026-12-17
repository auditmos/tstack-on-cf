import { sql } from "drizzle-orm";
import { logHealthCheckFailure } from "@/core/unhandled-error";
import { getDb } from "@/db/setup";
import type { DatabaseStatus } from "./schema";

/** Whether the database answers; a failure is logged as one `health_check_failed` line, never thrown. */
export async function checkDatabase(env: Env): Promise<DatabaseStatus> {
	try {
		const db = getDb();
		await db.execute(sql`SELECT 1`);
		return "connected";
	} catch (error) {
		logHealthCheckFailure({ check: "database", error, env });
		return "disconnected";
	}
}

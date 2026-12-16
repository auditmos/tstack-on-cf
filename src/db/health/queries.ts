import { sql } from "drizzle-orm";
import { redactSecrets } from "@/core/unhandled-error";
import { getDb } from "@/db/setup";
import type { DatabaseStatus } from "./schema";

/** Whether the database answers; a failure is logged with `env`'s secrets redacted, never thrown. */
export async function checkDatabase(env: Env): Promise<DatabaseStatus> {
	try {
		const db = getDb();
		await db.execute(sql`SELECT 1`);
		return "connected";
	} catch (err) {
		// biome-ignore lint/suspicious/noConsole: structured log for failed health checks surfaces in Workers tail
		console.error(
			JSON.stringify({
				message: "db health check failed",
				error: redactSecrets(err instanceof Error ? err.message : String(err), env),
			}),
		);
		return "disconnected";
	}
}

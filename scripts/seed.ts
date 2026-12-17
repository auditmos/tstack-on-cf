// Runs under tsx in Node: every import is by relative path, and none may reach
// `cloudflare:workers`.
import { InvariantError } from "../src/core/errors";
import { describeLoggedError } from "../src/core/unhandled-error";
import { clients } from "../src/db/client/table";
import { connectDatabase } from "../src/db/connection-string";

const sampleClients = [
	{ name: "John", surname: "Smith", email: "john.smith@example.com" },
	{ name: "Jane", surname: "Doe", email: "jane.doe@example.com" },
	{ name: "Alice", surname: "Johnson", email: "alice.johnson@example.com" },
	{ name: "Bob", surname: "Williams", email: "bob.williams@example.com" },
	{ name: "Charlie", surname: "Brown", email: "charlie.brown@example.com" },
	{ name: "Diana", surname: "Prince", email: "diana.prince@example.com" },
	{ name: "Edward", surname: "Norton", email: "edward.norton@example.com" },
	{ name: "Fiona", surname: "Apple", email: "fiona.apple@example.com" },
	{ name: "George", surname: "Miller", email: "george.miller@example.com" },
	{ name: "Hannah", surname: "Montana", email: "hannah.montana@example.com" },
];

async function seed(): Promise<void> {
	const host = process.env.DATABASE_HOST;
	const username = process.env.DATABASE_USERNAME;
	const password = process.env.DATABASE_PASSWORD;
	if (!host || !username || !password) {
		throw new InvariantError("Missing required DATABASE_* environment variables");
	}
	const db = connectDatabase({ host, username, password });

	console.log("Seeding database...");
	await db.insert(clients).values(sampleClients).onConflictDoNothing();
	console.log(`Seeded ${sampleClients.length} clients`);
	process.exit(0);
}

// One line, as the Worker's records are (#44, point 6): never the raw error,
// whose message can hold the SQL, its parameters or a credential.
seed().catch((error: unknown) => {
	console.error(
		JSON.stringify({ message: "seed_failed", error: describeLoggedError(error, process.env) }),
	);
	process.exit(1);
});

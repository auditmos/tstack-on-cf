import { drizzle } from "drizzle-orm/pg-proxy";
import { vi } from "vitest";
import type { Client } from "./schema";

const getDb = vi.hoisted(() => vi.fn());
vi.mock("@/db/setup", () => ({ getDb }));

import { InvariantError } from "@/core/errors";
import { createClient, getClients } from "./queries";

const input = { name: "Ada", surname: "Lovelace", email: "ada@example.com" };

// Postgres promises no order without ORDER BY: an updated row moves, and a page
// can repeat or skip one. The unique id settles two clients of the same name.
describe("getClients", () => {
	it("reads each page in one fixed order", async () => {
		const statements: string[] = [];
		getDb.mockReturnValue(
			drizzle(async (sql) => {
				statements.push(sql);
				return { rows: [] };
			}),
		);

		await getClients({ limit: 10, offset: 10 });

		const page = statements.find((sql) => sql.includes("limit"));
		expect(page).toMatch(
			/order by "clients"\."surname", "clients"\."name", "clients"\."id" limit \$1 offset \$2$/,
		);
	});
});

describe("createClient", () => {
	const returning = vi.fn<() => Promise<Client[]>>();

	beforeEach(() => {
		getDb.mockReturnValue({ insert: () => ({ values: () => ({ returning }) }) });
	});

	it("returns the inserted row", async () => {
		const row = { id: "0b9f3c1e-0000-4000-8000-000000000000", ...input } as Client;
		returning.mockImplementation(async () => [row]);

		await expect(createClient(input)).resolves.toBe(row);
	});

	// An insert with .returning() that yields no row means the database or the
	// driver broke its contract — there is nothing the caller could fix.
	it("throws an InvariantError when the insert returns no row", async () => {
		returning.mockImplementation(async () => []);

		await expect(createClient(input)).rejects.toBeInstanceOf(InvariantError);
	});
});

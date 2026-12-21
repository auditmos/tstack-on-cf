import { vi } from "vitest";

// The database is the boundary: its queries are stubbed, the request schemas stay real.
vi.mock("@/db/client", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	createClient: vi.fn(),
	deleteClient: vi.fn(),
	getClient: vi.fn(),
	getClients: vi.fn(),
	updateClient: vi.fn(),
}));

import {
	type Client,
	createClient,
	deleteClient,
	getClient,
	getClients,
	updateClient,
} from "@/db/client";
import { apiHono } from "@/hono/api";

const ADA: Client = {
	id: "0b9f3c1e-0000-4000-8000-000000000000",
	name: "Ada",
	surname: "Lovelace",
	email: "ada@example.com",
};

function send(method: string, path: string, body?: string) {
	return apiHono.request(path, {
		method,
		headers: { "Content-Type": "application/json" },
		body,
	});
}

function post(body: unknown) {
	return send("POST", "/api/clients", JSON.stringify(body));
}

describe("clients API success responses", () => {
	it("lists clients with their pagination", async () => {
		const pagination = { total: 1, limit: 10, offset: 0, hasMore: false };
		vi.mocked(getClients).mockResolvedValue({ data: [ADA], pagination });

		const res = await apiHono.request("/api/clients");

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: [ADA], pagination });
	});

	it("wraps a fetched client in data", async () => {
		vi.mocked(getClient).mockResolvedValue(ADA);

		const res = await apiHono.request(`/api/clients/${ADA.id}`);

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: ADA });
	});

	it("wraps a created client in data, with 201", async () => {
		vi.mocked(createClient).mockResolvedValue(ADA);

		const res = await post({ name: "Ada", surname: "Lovelace", email: "ada@example.com" });

		expect(res.status).toBe(201);
		expect(await res.json()).toEqual({ data: ADA });
	});

	it("wraps an updated client in data", async () => {
		vi.mocked(updateClient).mockResolvedValue(ADA);

		const res = await send("PUT", `/api/clients/${ADA.id}`, JSON.stringify({ name: "Ada" }));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: ADA });
	});

	it("answers a delete with 204 and no body", async () => {
		vi.mocked(deleteClient).mockResolvedValue(true);

		const res = await send("DELETE", `/api/clients/${ADA.id}`);

		expect(res.status).toBe(204);
		expect(await res.text()).toBe("");
	});
});

/**
 * What is asserted is the body a client gets back: the failing issue's own
 * message and the field it belongs to — never Zod's JSON dump of every issue.
 */
describe("clients API validation errors", () => {
	// Browsers accept a dotless domain for type="email"; the schema does not. This
	// is the case a real user can reach from the form.
	it("names the field and gives its message when the body is invalid", async () => {
		const res = await post({ name: "Ada", surname: "Lovelace", email: "ada@example" });

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "Invalid email format",
			code: "VALIDATION",
			field: "email",
			requestId: expect.any(String),
		});
	});

	it("reports the first failing field when several fail", async () => {
		const res = await post({ name: "", surname: "Lovelace", email: "nope" });

		expect(await res.json()).toMatchObject({ error: "Name is required", field: "name" });
	});

	it.each([
		["POST", "/api/clients"],
		["PUT", `/api/clients/${ADA.id}`],
	])("rejects a %s body that is not JSON with 400", async (method, path) => {
		const res = await send(method, path, "{not json");

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "Request body must be valid JSON",
			code: "VALIDATION",
			requestId: expect.any(String),
		});
	});

	it("names the path parameter when an id is malformed", async () => {
		const res = await apiHono.request("/api/clients/not-a-uuid");

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "Invalid ID format",
			code: "VALIDATION",
			field: "id",
			requestId: expect.any(String),
		});
	});

	it("names the query parameter when pagination is out of range", async () => {
		const res = await apiHono.request("/api/clients?limit=500");

		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ code: "VALIDATION", field: "limit" });
	});

	// Postgres takes only a bigint for LIMIT and OFFSET: anything else would be a 500.
	it.each([
		["limit", "1.5"],
		["offset", "0.5"],
		["offset", "1e300"],
	])("rejects a %s of %s before the database does", async (field, value) => {
		const res = await apiHono.request(`/api/clients?${field}=${value}`);

		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ code: "VALIDATION", field });
	});
});

/** What Drizzle throws on a unique constraint: the pg error sits on `cause`. */
function uniqueViolation(): Error {
	const pgError = Object.assign(new Error("duplicate key value"), { code: "23505" });
	return new Error("Failed query: insert into clients", { cause: pgError });
}

describe("clients API domain errors", () => {
	it.each([
		["GET", () => vi.mocked(getClient).mockResolvedValue(null)],
		["PUT", () => vi.mocked(updateClient).mockResolvedValue(null)],
		["DELETE", () => vi.mocked(deleteClient).mockResolvedValue(false)],
	] as const)("answers a %s for an unknown id with 404", async (method, findsNothing) => {
		findsNothing();

		const body = method === "PUT" ? JSON.stringify({ name: "Ada" }) : undefined;
		const res = await send(method, `/api/clients/${ADA.id}`, body);

		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({
			error: "Client not found",
			code: "NOT_FOUND",
			requestId: expect.any(String),
		});
	});

	it.each([
		["POST", "/api/clients", createClient],
		["PUT", `/api/clients/${ADA.id}`, updateClient],
	] as const)(
		"answers a %s with a taken email with 409 on the email field",
		async (method, path, query) => {
			vi.mocked(query).mockRejectedValue(uniqueViolation());

			const res = await send(
				method,
				path,
				JSON.stringify({ name: "Ada", surname: "Lovelace", email: ADA.email }),
			);

			expect(res.status).toBe(409);
			expect(await res.json()).toEqual({
				error: "Email already exists",
				code: "CONFLICT",
				field: "email",
				requestId: expect.any(String),
			});
		},
	);

	it("lets any other database failure become the generic 500", async () => {
		vi.mocked(createClient).mockRejectedValue(new Error("connection reset"));
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await post({ name: "Ada", surname: "Lovelace", email: ADA.email });

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId: expect.any(String),
			});
		} finally {
			errorSpy.mockRestore();
		}
	});
});

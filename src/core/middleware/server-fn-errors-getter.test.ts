import { redirect } from "@tanstack/react-router";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	failureOf,
	LEAK,
	rejectSoon,
	sentFor,
	withGetter,
} from "./server-fn-call.fixture";

// A getter the walk reads while the boundary runs, and that throws, is handled
// like a throw (#56): the call rejects with the 500 INTERNAL AppError, never
// the message, and one record is logged; an AppError passes whole.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The request Start is serving; `getRequest()` returns it, as Start's request context would. */
const serving = vi.hoisted(() => ({ request: new Request("https://app.test/") }));

// Server-only modules the middleware reads; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PASSWORD: "s3cr3t-pass-123" } }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => serving.request }));

/** Starts a new request to a server function, with `cfRay` as its `cf-ray` header, or none. */
function startRequest(cfRay: string | null): void {
	const headers: Record<string, string> = cfRay === null ? {} : { "cf-ray": cfRay };
	serving.request = new Request("https://app.test/_serverFn/fn-id", { headers });
}

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
	startRequest(CF_RAY);
	errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	errorSpy.mockRestore();
});

/** Every record `console.error` was called with. */
function loggedRecords(): Record<string, unknown>[] {
	return errorSpy.mock.calls.map(([raw]) => JSON.parse(raw as string) as Record<string, unknown>);
}

const INTERNAL = { message: "Internal server error", code: "INTERNAL", status: 500 };

/** Each value a getter can throw: an `Error`, then what is not one. */
const FAILURES: [string, unknown][] = [
	["an Error", new Error(LEAK)],
	["a string", LEAK],
	["a plain object", { message: LEAK }],
	["null", null],
	["undefined", undefined],
];

/** Each slot the walk reads while the boundary runs, holding a getter that throws `failure`. */
const GETTERS: [string, (failure: unknown) => unknown][] = [
	["a plain object's key: { get x() }", (failure) => withGetter({}, "x", failure)],
	["a null-prototype object's key", (failure) => withGetter(Object.create(null), "x", failure)],
	["an array's index", (failure) => withGetter([], 0, failure)],
	[
		"a well-known symbol seroval sends: { get [Symbol.toStringTag]() }",
		(failure) => withGetter({}, Symbol.toStringTag, failure),
	],
	[
		"the then the walk tests for: { get then() }",
		(failure) => ({ a: withGetter({}, "then", failure) }),
	],
	[
		"an object in a Map value, in an array: [new Map([['k', { get x() }]])]",
		(failure) => [new Map([["k", withGetter({}, "x", failure)]])],
	],
	["an object in a Set member", (failure) => new Set([withGetter({}, "x", failure)])],
	[
		"an async iterable's own property: { items } with { get x() }",
		(failure) => ({ items: withGetter((async function* () {})(), "x", failure) }),
	],
	[
		"a sync iterable's own property: { rows } with { get x() }",
		(failure) => ({ rows: withGetter((function* () {})(), "x", failure) }),
	],
];

describe("serverFnErrors on a result holding a getter that throws", () => {
	it.each(
		GETTERS.flatMap(([where, make]) => FAILURES.map(([label, f]) => [where, label, make, f])),
	)(
		"%s, throwing %s: the call rejects with the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_where, _label, make, failure) => {
			const thrown = await failureOf(
				callServerFn((make as (failure: unknown) => unknown)(failure), "listRows"),
			);
			const { wire, client } = await sentFor(thrown);

			expect(thrown).toBeInstanceOf(AppError);
			expect(client).toBeInstanceOf(AppError);
			expect(client).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			expect(wire).not.toContain("Failed query");
			expect(wire).not.toContain(DATABASE_PASSWORD);
			const records = loggedRecords();
			expect(records).toHaveLength(1);
			expect(records[0]).toMatchObject({
				message: "unhandled_error",
				requestId: CF_RAY,
				method: "GET",
				route: "serverFn:listRows",
			});
			expect(JSON.stringify(records)).not.toContain(DATABASE_PASSWORD);
		},
	);

	it("without a cf-ray, the error and the record carry the one UUID drawn for the request", async () => {
		startRequest(null);
		const thrown = (await failureOf(
			callServerFn(withGetter({}, "x", new Error(LEAK))),
		)) as AppError;

		expect(thrown).toMatchObject(INTERNAL);
		expect(thrown.requestId).toMatch(UUID);
		expect(loggedRecords()).toEqual([expect.objectContaining({ requestId: thrown.requestId })]);

		// A second server function failing in the same request draws no new id.
		const again = (await failureOf(
			callServerFn(withGetter({}, "y", new Error(LEAK)), "other"),
		)) as AppError;
		expect(again.requestId).toBe(thrown.requestId);
		expect(loggedRecords().map((record) => record.requestId)).toEqual([
			thrown.requestId,
			thrown.requestId,
		]);
	});

	it("an AppError from a getter: the call rejects with it whole, with the request's id, and nothing is logged", async () => {
		const taken = new AppError("Taken", "CONFLICT", 409, "email");
		const thrown = await failureOf(callServerFn({ rows: [withGetter({}, "x", taken)] }));
		const { client } = await sentFor(thrown);

		expect(thrown).toBe(taken);
		expect(client).toBeInstanceOf(AppError);
		expect(client).toMatchObject({
			message: "Taken",
			code: "CONFLICT",
			status: 409,
			field: "email",
			requestId: CF_RAY,
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("a redirect() from a getter: the call rejects with the same object, and nothing is logged", async () => {
		const navigation = redirect({ to: "/" });
		const thrown = await failureOf(callServerFn(withGetter({}, "x", navigation)));

		expect(thrown).toBe(navigation);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("a source wrapped before the getter threw fails later under the same request's id: one record each", async () => {
		const result = {
			later: rejectSoon(new Error(LEAK)),
			items: withGetter((async function* () {})(), "x", new Error(LEAK)),
		};
		const thrown = (await failureOf(callServerFn(result))) as AppError;
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(thrown).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		const records = loggedRecords();
		expect(records).toHaveLength(2);
		for (const record of records) expect(record).toMatchObject({ requestId: CF_RAY });
	});
});

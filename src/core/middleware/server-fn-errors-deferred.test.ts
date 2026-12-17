import { notFound, redirect } from "@tanstack/react-router";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	FORMS,
	LEAK,
	overTheWire,
	rejectSoon,
	viaIterable,
	viaPromise,
	viaStream,
} from "./server-fn-call.fixture";

// A server function's result can deliver a failure after the handler returned:
// a promise rejects, an async iterable throws, a ReadableStream errors (#52).
// What the boundary does with a thrown value is `server-fn-errors.test.ts`'s;
// how far the walk reaches is `server-fn-errors-walk.test.ts`'s.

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

/** Each value a source can fail with: an `Error`, then what is not one. */
const FAILURES: [string, unknown][] = [
	["an Error", new Error(LEAK)],
	["a string", LEAK],
	["a plain object", { message: LEAK }],
	["null", null],
	["undefined", undefined],
];

const ROWS = FORMS.flatMap(([form, shape]) =>
	FAILURES.map(([label, failure]) => [form, label, shape, failure] as const),
);

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
	startRequest(CF_RAY);
	errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	errorSpy.mockRestore();
});

/** The one record `console.error` was called with. */
function loggedRecord(): Record<string, unknown> {
	expect(errorSpy).toHaveBeenCalledTimes(1);
	const [raw] = errorSpy.mock.calls[0] ?? [];
	return JSON.parse(raw as string) as Record<string, unknown>;
}

const INTERNAL = { message: "Internal server error", code: "INTERNAL", status: 500 };

describe("serverFnErrors on a failure the result delivers after the handler returned", () => {
	it.each(ROWS)(
		"%s, failing with %s: the client reads the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_form, _label, { result, read, before }, failure) => {
			const { client, wire } = overTheWire(await callServerFn(result(failure)));
			const got = await read(client);
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(got.before).toEqual(before);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			const record = loggedRecord();
			expect(record).toMatchObject({
				message: "unhandled_error",
				requestId: CF_RAY,
				method: "GET",
				route: "serverFn:listClients",
			});
			expect(JSON.stringify(record)).not.toContain(DATABASE_PASSWORD);
		},
	);

	/** A value whose walk fails: reading its `rows` throws the leak, as a getter on a driver's row might. */
	const poisoned = (): Bag => ({
		get rows(): never {
			throw new Error(LEAK);
		},
	});

	// Round 2, finding 3: a value delivered later whose walk throws is a failure like any other.
	const POISONED: [string, () => unknown, (client: unknown) => Promise<{ failure: unknown }>][] = [
		[
			"a promise's resolved value",
			() => ({ later: Promise.resolve(poisoned()) }),
			(client) => viaPromise((client as Bag).later),
		],
		[
			"an async iterable's item",
			() => ({
				items: (async function* () {
					yield poisoned();
				})(),
			}),
			(client) => viaIterable((client as Bag).items),
		],
		[
			"an async iterable's return value",
			() => ({
				items: {
					[Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: poisoned() }) }),
				},
			}),
			(client) => viaIterable((client as Bag).items),
		],
		[
			"a stream chunk",
			() => ({
				stream: new ReadableStream({
					start(controller) {
						controller.enqueue(poisoned());
						controller.close();
					},
				}),
			}),
			(client) => viaStream((client as Bag).stream),
		],
	];

	it.each(POISONED)(
		"%s whose walk throws: the client reads the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_where, result, read) => {
			const { client, wire } = overTheWire(await callServerFn(result()));
			const { failure } = await read(client);
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(failure).toBeInstanceOf(AppError);
			expect(failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			expect(loggedRecord()).toMatchObject({ requestId: CF_RAY, route: "serverFn:listClients" });
		},
	);

	it.each(FORMS)(
		"%s, failing with an AppError: the client reads it whole, with the call's requestId, and nothing is logged",
		async (_form, { result, read, before }) => {
			const taken = new AppError("Taken", "CONFLICT", 409, "email");
			const { client, wire } = overTheWire(await callServerFn(result(taken)));
			const got = await read(client);
			await wire;

			expect(got.before).toEqual(before);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({
				message: "Taken",
				code: "CONFLICT",
				status: 409,
				field: "email",
				requestId: CF_RAY,
			});
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	const NAVIGATION: [string, () => unknown][] = [
		["a redirect()", () => redirect({ to: "/" })],
		["a notFound()", () => notFound()],
		["a Response", () => new Response(null, { status: 204 })],
	];

	it.each(
		FORMS.flatMap(([form, shape]) =>
			NAVIGATION.map(([label, make]) => [form, label, shape, make] as const),
		),
	)(
		"%s, failing with %s: the boundary's caller gets the same object, and nothing is logged",
		async (_form, _label, { result, read }, make) => {
			const navigation = make();
			const returned = await callServerFn(result(navigation));
			const got = await read(returned.result);

			expect(got.failure).toBe(navigation);
			expect(got.failure).not.toHaveProperty("requestId");
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it("takes the record's requestId, method and route when the boundary runs, not when the source fails", async () => {
		const returned = await callServerFn({ later: rejectSoon(new Error(LEAK)) });
		startRequest("a-later-request");
		const got = await viaPromise((returned.result as Bag).later);

		expect(got.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		expect(loggedRecord()).toMatchObject({
			requestId: CF_RAY,
			method: "GET",
			route: "serverFn:listClients",
		});
	});

	it("logs one record for one rejected promise the result holds twice", async () => {
		const later = rejectSoon(new Error(LEAK));
		const { client, wire } = overTheWire(await callServerFn({ a: later, b: [later] }));
		const first = await viaPromise((client as Bag).a);
		const second = await viaPromise(((client as Bag).b as unknown[])[0]);
		await wire;

		expect(first.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		expect(second.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		expect(loggedRecord().requestId).toBe(CF_RAY);
	});

	it("logs one record for a rejected promise that nothing awaits", async () => {
		await callServerFn({ later: rejectSoon(new Error(LEAK)) });
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(loggedRecord()).toMatchObject({ requestId: CF_RAY, route: "serverFn:listClients" });
	});

	it.each(
		FORMS.flatMap(([form, shape]) => [
			[form, CF_RAY, shape],
			[form, null, shape],
		]),
	)(
		"%s, returned by a server function that returns another's guarded result, cf-ray %s: one record, under the client's requestId",
		async (_form, cfRay, { result, read }) => {
			startRequest(cfRay as string | null);
			const inner = await callServerFn(result(new Error(LEAK)), "inner");
			const { client, wire } = overTheWire(await callServerFn(inner.result, "outer"));
			const got = await read(client);
			await wire;

			const failure = got.failure as AppError;
			expect(failure).toMatchObject(INTERNAL);
			if (cfRay === null) expect(failure.requestId).toMatch(UUID);
			else expect(failure.requestId).toBe(cfRay);
			expect(loggedRecord()).toMatchObject({
				requestId: failure.requestId,
				route: "serverFn:inner",
			});
		},
	);
});

/** A promise that resolves to `value` on the next timer tick. */
function resolveSoon<T>(value: T): Promise<T> {
	return new Promise((resolve) => {
		setTimeout(() => resolve(value), 1);
	});
}

/** A result that delivers values, items and chunks, in an order worth keeping, and never fails. */
function succeeding(): unknown {
	return {
		later: resolveSoon({ id: 1, tags: ["a", "b"] }),
		list: [1, resolveSoon("two"), 3],
		byKey: new Map<string, unknown>([
			["x", 1],
			["y", resolveSoon(2)],
			["z", 3],
		]),
		members: new Set<unknown>(["a", resolveSoon("b"), "c"]),
		nested: resolveSoon({ inner: resolveSoon([1, 2]) }),
		items: (async function* () {
			yield 1;
			yield { n: 2 };
			yield resolveSoon(3);
			return "done";
		})(),
		stream: new ReadableStream({
			start(controller) {
				controller.enqueue("a");
				controller.enqueue({ b: 2 });
				controller.close();
			},
		}),
	};
}

/**
 * `value` read to the end, as plain data: a promise as what it resolves to, a
 * stream as its chunks, an async iterable as its items and what it returns,
 * a `Map` or `Set` as its entries, so their order counts.
 */
async function drain(value: unknown): Promise<unknown> {
	if (value instanceof Promise) return drain(await value);
	if (value instanceof ReadableStream) return { chunks: await chunksOf(value) };
	if (typeof value !== "object" || value === null) return value;
	if (Symbol.asyncIterator in value) return itemsOf(value as AsyncIterable<unknown>);
	if (Array.isArray(value)) return Promise.all(value.map(drain));
	if (value instanceof Map) {
		return { map: await Promise.all([...value].map(async ([k, v]) => [k, await drain(v)])) };
	}
	if (value instanceof Set) return { set: await Promise.all([...value].map(drain)) };
	const entries = Object.entries(value).map(async ([k, v]) => [k, await drain(v)]);
	return Object.fromEntries(await Promise.all(entries));
}

async function chunksOf(stream: ReadableStream<unknown>): Promise<unknown[]> {
	const reader = stream.getReader();
	const chunks: unknown[] = [];
	for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
		chunks.push(await drain(chunk.value));
	}
	return chunks;
}

async function itemsOf(iterable: AsyncIterable<unknown>): Promise<unknown> {
	const iterator = iterable[Symbol.asyncIterator]();
	const items: unknown[] = [];
	for (let step = await iterator.next(); ; step = await iterator.next()) {
		if (step.done) return { items, returned: await drain(step.value) };
		items.push(await drain(step.value));
	}
}

describe("serverFnErrors on a result that delivers without failing", () => {
	it("delivers the same values, items and chunks, in the same order, as without the boundary", async () => {
		const guarded = overTheWire(await callServerFn(succeeding()));
		const unguarded = overTheWire({ result: succeeding() });
		const got = await drain(guarded.client);
		await guarded.wire;

		expect(got).toEqual(await drain(unguarded.client));
		expect(got).toEqual({
			later: { id: 1, tags: ["a", "b"] },
			list: [1, "two", 3],
			byKey: {
				map: [
					["x", 1],
					["y", 2],
					["z", 3],
				],
			},
			members: { set: ["a", "b", "c"] },
			nested: { inner: [1, 2] },
			items: { items: [1, { n: 2 }, 3], returned: "done" },
			stream: { chunks: ["a", { b: 2 }] },
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

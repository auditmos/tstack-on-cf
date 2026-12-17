import { redirect } from "@tanstack/react-router";
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONAsync, toCrossJSONStream } from "seroval";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	failureOf,
	LEAK,
	overTheWire,
	type Returned,
	rejectSoon,
	viaPromise,
	viaSyncIterable,
} from "./server-fn-call.fixture";
import { appErrorAdapter } from "./server-fn-errors";

// A failure raised while a server function's result is read for sending, after
// the boundary returned, is handled like a throw (#56): a getter the walk reads
// and that throws, and a sync iterable, which seroval reads to its end when it
// serializes the result. The client reads the 500 INTERNAL AppError, never the
// message, and one record is logged; an AppError passes whole.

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

const PLUGINS = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];

/**
 * What Start sends for a call that rejected with `error` (`toCrossJSONAsync`,
 * the app's adapters ahead of the router's plugins), and what its client reads.
 */
async function sentFor(error: unknown): Promise<{ wire: string; client: unknown }> {
	const wire = JSON.stringify(await toCrossJSONAsync(error, { refs: new Map(), plugins: PLUGINS }));
	return { wire, client: fromCrossJSON(JSON.parse(wire), { refs: new Map(), plugins: PLUGINS }) };
}

/** Each value a source can fail with: an `Error`, then what is not one. */
const FAILURES: [string, unknown][] = [
	["an Error", new Error(LEAK)],
	["a string", LEAK],
	["a plain object", { message: LEAK }],
	["null", null],
	["undefined", undefined],
];

/** `target` with an enumerable getter at `key` that throws `failure`. */
function withGetter<T extends object>(target: T, key: PropertyKey, failure: unknown): T {
	return Object.defineProperty(target, key, {
		get: () => {
			throw failure;
		},
		enumerable: true,
		configurable: true,
	});
}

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
		"an object in a Map value, in an array: [new Map([['k', { get x() }]])]",
		(failure) => [new Map([["k", withGetter({}, "x", failure)]])],
	],
	["an object in a Set member", (failure) => new Set([withGetter({}, "x", failure)])],
	[
		"an async iterable's own property: { items } with { get x() }",
		(failure) => ({ items: withGetter((async function* () {})(), "x", failure) }),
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

/** A class whose instances are sync iterables: they yield 1, then throw `failure`. */
class Rows {
	// Private, so seroval does not send it as one of the instance's properties.
	readonly #failure: unknown;
	constructor(failure: unknown) {
		this.#failure = failure;
	}
	*[Symbol.iterator](): Generator<number> {
		yield 1;
		throw this.#failure;
	}
}

/** A shape a result can hold a sync iterable in that yields 1, then throws `failure`. */
interface SyncForm {
	result: (failure: unknown) => unknown;
	/** Where the iterable is in a copy of that result, the client's or the boundary's. */
	rows: (value: unknown) => unknown;
}

const rowsOf = (value: unknown): unknown => (value as Bag).rows;

const SYNC_FORMS: [string, SyncForm][] = [
	[
		"a plain object with the method: { rows: { *[Symbol.iterator]() } }",
		{
			result: (failure) => ({
				rows: {
					*[Symbol.iterator]() {
						yield 1;
						throw failure;
					},
				},
			}),
			rows: rowsOf,
		},
	],
	[
		"a generator object: { rows: (function* () {})() }",
		{
			result: (failure) => ({
				rows: (function* () {
					yield 1;
					throw failure;
				})(),
			}),
			rows: rowsOf,
		},
	],
	[
		"a class instance with the method: { rows: new Rows() }",
		{ result: (failure) => ({ rows: new Rows(failure) }), rows: rowsOf },
	],
	[
		"a null-prototype object with the method",
		{
			result: (failure) => ({
				rows: Object.assign(Object.create(null), {
					[Symbol.iterator]: () => new Rows(failure)[Symbol.iterator](),
				}),
			}),
			rows: rowsOf,
		},
	],
	[
		"a hand-written iterator whose next throws once, then ends: { rows: { [Symbol.iterator]: () => ({ next }) } }",
		{
			result: (failure) => ({
				rows: {
					[Symbol.iterator]: () => {
						let steps = 0;
						return {
							next: () => {
								steps++;
								if (steps === 1) return { done: false, value: 1 };
								if (steps === 2) throw failure;
								return { done: true, value: undefined };
							},
						};
					},
				},
			}),
			rows: rowsOf,
		},
	],
	[
		"the whole result: a generator object",
		{ result: (failure) => new Rows(failure)[Symbol.iterator](), rows: (value) => value },
	],
	[
		"in a Set member, in a Map value, in an array: [new Map([['k', new Set([rows])]])]",
		{
			result: (failure) => [new Map([["k", new Set([new Rows(failure)])]])],
			rows: (value) => {
				const [map] = value as Map<string, Set<unknown>>[];
				const [rows] = map?.get("k") ?? [];
				return rows;
			},
		},
	],
];

describe("serverFnErrors on a result holding a sync iterable that throws", () => {
	it.each(
		SYNC_FORMS.flatMap(([form, shape]) => FAILURES.map(([label, f]) => [form, label, shape, f])),
	)(
		"%s, throwing %s: the client reads 1, then the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_form, _label, shape, failure) => {
			const { result, rows } = shape as SyncForm;
			const { client, wire } = overTheWire(await callServerFn(result(failure), "listRows"));
			const got = viaSyncIterable(rows(client));
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(got.before).toEqual([1]);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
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

	it.each(SYNC_FORMS)(
		"%s, throwing an AppError: the client reads 1, then the AppError whole, with the call's requestId, and nothing is logged",
		async (_form, { result, rows }) => {
			const taken = new AppError("Taken", "CONFLICT", 409, "email");
			const { client, wire } = overTheWire(await callServerFn(result(taken)));
			const got = viaSyncIterable(rows(client));
			await wire;

			expect(got.before).toEqual([1]);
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

	/** A value whose walk fails: reading its `rows` throws the leak, as a getter on a driver's row might. */
	const poisoned = (): Bag => withGetter({}, "rows", new Error(LEAK));

	/** A sync iterable whose iterator's first step is `first`, then ends: seroval reads one to its end. */
	const firstStepIs = (first: () => IteratorResult<unknown>): Iterable<unknown> => ({
		[Symbol.iterator]: () => {
			let steps = 0;
			return { next: () => (steps++ === 0 ? first() : { done: true, value: undefined }) };
		},
	});

	/** The items of the client's `rows`, read to the end. */
	const itemsOf = (client: unknown): unknown[] => [...(rowsOf(client) as Iterable<unknown>)];

	const LATER: [string, () => unknown, (client: unknown) => Promise<{ failure: unknown }>][] = [
		[
			"an item that is a promise that rejects",
			() => ({
				rows: {
					*[Symbol.iterator]() {
						yield rejectSoon(new Error(LEAK));
					},
				},
			}),
			(client) => viaPromise(itemsOf(client)[0]),
		],
		[
			"an item holding a promise that rejects: yielding { inner }",
			() => ({
				rows: {
					*[Symbol.iterator]() {
						yield { inner: rejectSoon(new Error(LEAK)) };
					},
				},
			}),
			(client) => viaPromise((itemsOf(client)[0] as Bag).inner),
		],
		[
			"a return value holding a promise that rejects: returning { inner }",
			() => ({
				rows: firstStepIs(() => ({ done: true, value: { inner: rejectSoon(new Error(LEAK)) } })),
			}),
			(client) => {
				const step = (rowsOf(client) as Iterable<unknown>)[Symbol.iterator]().next();
				return viaPromise((step.value as Bag).inner);
			},
		],
		[
			"an item whose walk throws: yielding { get rows() }",
			() => ({ rows: firstStepIs(() => ({ done: false, value: poisoned() })) }),
			async (client) => viaSyncIterable(rowsOf(client)),
		],
		[
			"a promise resolving to { rows } holding the sync iterable",
			() => ({ later: Promise.resolve({ rows: new Rows(new Error(LEAK)) }) }),
			async (client) => viaSyncIterable(rowsOf(await (client as Bag).later)),
		],
	];

	it.each(LATER)(
		"%s: the client reads the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_where, result, read) => {
			const { client, wire } = overTheWire(await callServerFn(result()));
			const { failure } = await read(client);
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(failure).toBeInstanceOf(AppError);
			expect(failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			expect(loggedRecords()).toEqual([
				expect.objectContaining({ requestId: CF_RAY, route: "serverFn:listClients" }),
			]);
		},
	);

	it("whose [Symbol.iterator]() throws: serializing fails with the 500 INTERNAL AppError, never the message, one record", async () => {
		const rows = {
			[Symbol.iterator]: (): never => {
				throw new Error(LEAK);
			},
		};
		const failure = serializationFailureOf(await callServerFn({ rows }));
		const { wire, client } = await sentFor(failure);

		expect(client).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		expect(wire).not.toContain(DATABASE_PASSWORD);
		expect(loggedRecords()).toHaveLength(1);
	});
});

/**
 * The error Start's `serializeResult` rejects the call with when sending
 * `returned` fails while the result is first read (seroval's `onError`).
 */
function serializationFailureOf(returned: Returned): unknown {
	let failure: unknown;
	toCrossJSONStream(
		{ result: returned.result, error: returned.error, context: {} },
		{
			refs: new Map(),
			plugins: PLUGINS,
			onParse: () => {},
			onError: (error) => {
				failure ??= error;
			},
		},
	);
	if (failure === undefined) expect.fail("the result was sent; expected sending it to fail");
	return failure;
}

/** Every step of a sync iterable, to the one that ends it, each value settled. */
async function stepsOf(iterable: unknown): Promise<unknown[]> {
	const iterator = (iterable as Iterable<unknown>)[Symbol.iterator]();
	const steps: unknown[] = [];
	for (let step = iterator.next(); ; step = iterator.next()) {
		steps.push({ done: step.done === true, value: await step.value });
		if (step.done) return steps;
	}
}

describe("serverFnErrors on a sync iterable that does not fail", () => {
	const clean = (): Bag => ({
		rows: (function* () {
			yield 1;
			yield { n: 2 };
			yield Promise.resolve(3);
			return "done";
		})(),
	});

	it("the client reads the same steps, values and return value, as without the boundary", async () => {
		const guarded = overTheWire(await callServerFn(clean()));
		const direct = overTheWire({ result: clean() });
		const got = await stepsOf((guarded.client as Bag).rows);
		await guarded.wire;

		expect(got).toEqual(await stepsOf((direct.client as Bag).rows));
		expect(got).toEqual([
			{ done: false, value: 1 },
			{ done: false, value: { n: 2 } },
			{ done: false, value: 3 },
			{ done: true, value: "done" },
		]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("a generator's wrapper can be stepped on the server: next, return and throw reach the generator", async () => {
		const seen: string[] = [];
		const rows = (function* (): Generator<number, void, unknown> {
			try {
				const sent = yield 1;
				seen.push(`sent ${String(sent)}`);
				yield 2;
			} finally {
				seen.push("finally");
			}
		})();
		const wrapper = ((await callServerFn({ rows })).result as Bag).rows as Generator<unknown>;

		expect(wrapper).not.toBe(rows);
		expect(wrapper[Symbol.iterator]()).toBe(wrapper);
		expect(wrapper.next()).toEqual({ done: false, value: 1 });
		expect(wrapper.next("x")).toEqual({ done: false, value: 2 });
		expect(wrapper.return("early")).toEqual({ done: true, value: "early" });
		expect(seen).toEqual(["sent x", "finally"]);
		expect(() => wrapper.throw(new Error(LEAK))).toThrow(AppError);
	});
});

import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	LEAK,
	overTheWire,
	rejectSoon,
	sentFor,
	serializationFailureOf,
	viaPromise,
	viaSyncIterable,
	withGetter,
} from "./server-fn-call.fixture";

// A sync iterable in a server function's result is guarded like an async one
// (#56): seroval reads it to its end when it sends the result, after the
// boundary returned, and a throw there is handled like a throw. The client
// reads the 500 INTERNAL AppError, never the message, and one record is
// logged; an AppError passes whole; items and return value arrive unchanged.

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

/** Each value a source can fail with: an `Error`, then what is not one. */
const FAILURES: [string, unknown][] = [
	["an Error", new Error(LEAK)],
	["a string", LEAK],
	["a plain object", { message: LEAK }],
	["null", null],
	["undefined", undefined],
];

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

		expect(client).toBeInstanceOf(AppError);
		expect(client).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
		expect(wire).not.toContain("Failed query");
		expect(wire).not.toContain(DATABASE_PASSWORD);
		expect(loggedRecords()).toEqual([
			expect.objectContaining({ requestId: CF_RAY, route: "serverFn:listClients" }),
		]);
	});

	it.each([
		["a cf-ray", CF_RAY],
		["no cf-ray", null],
	])(
		"returned by a server function that returns another's guarded result, with %s: one record, under the client's requestId",
		async (_label, cfRay) => {
			startRequest(cfRay);
			const inner = await callServerFn({ rows: new Rows(new Error(LEAK)) }, "inner");
			const { client, wire } = overTheWire(await callServerFn(inner.result, "outer"));
			const got = viaSyncIterable(rowsOf(client));
			await wire;

			const failure = got.failure as AppError;
			expect(got.before).toEqual([1]);
			expect(failure).toMatchObject(INTERNAL);
			if (cfRay === null) expect(failure.requestId).toMatch(/^[0-9a-f-]{36}$/);
			else expect(failure.requestId).toBe(cfRay);
			expect(loggedRecords()).toEqual([
				expect.objectContaining({ requestId: failure.requestId, route: "serverFn:inner" }),
			]);
		},
	);
});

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

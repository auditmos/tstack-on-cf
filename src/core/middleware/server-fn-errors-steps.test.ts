import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	LEAK,
	overTheWire,
	sentFor,
	serializationFailureOf,
	viaPromise,
	viaSyncIterable,
	withGetter,
} from "./server-fn-call.fixture";

// How a guarded iterable reads its source's steps (#56, round 2): `done` as
// seroval reads it (finding 1), a sync source's first failure as its last
// step (finding 2), a failure while its iterator is made (finding 3), and a
// source whose wrapper could not be built (finding 4). The right answer in
// each row is what seroval gives without the boundary, or the rule named.

/** The request Start is serving; `getRequest()` returns it, as Start's request context would. */
const serving = vi.hoisted(() => ({ request: new Request("https://app.test/") }));

// Server-only modules the middleware reads; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PASSWORD: "s3cr3t-pass-123" } }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => serving.request }));

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
	serving.request = new Request("https://app.test/_serverFn/fn-id", {
		headers: { "cf-ray": CF_RAY },
	});
	errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	errorSpy.mockRestore();
});

/** A source that never ends is cut here, so a test that fails still ends. */
const CAP = 200;

type Protocol = "sync" | "async";

/** An iterable, sync or async, whose iterator's `next` answers `step(call)`, call 1 first; it ends at `CAP`. */
function iterableOf(
	protocol: Protocol,
	step: (call: number) => unknown,
): { rows: Bag; calls: () => number } {
	let calls = 0;
	const next = (): unknown => {
		calls++;
		return calls > CAP ? { done: true, value: undefined } : step(calls);
	};
	const rows =
		protocol === "sync"
			? { [Symbol.iterator]: () => ({ next }) }
			: { [Symbol.asyncIterator]: () => ({ next: async () => next() }) };
	return { rows, calls: () => calls };
}

/** Every item the client reads from `rows`, sync or async. */
async function itemsOf(protocol: Protocol, rows: unknown): Promise<unknown[]> {
	if (protocol === "sync") return [...(rows as Iterable<unknown>)];
	const items: unknown[] = [];
	for await (const item of rows as AsyncIterable<unknown>) items.push(item);
	return items;
}

/** What the client reads from `{ rows }`, sent with the boundary or without it, and how often `next` was called. */
async function sent(
	protocol: Protocol,
	step: (call: number) => unknown,
	boundary: boolean,
): Promise<{ items: unknown[]; calls: number }> {
	const { rows, calls } = iterableOf(protocol, step);
	const returned = boundary ? await callServerFn({ rows }) : { result: { rows } };
	const { client, wire } = overTheWire(returned);
	const items = await itemsOf(protocol, (client as Bag).rows);
	await wire;
	return { items, calls: calls() };
}

/** Each `done` a source can end with, given as a step after the items 1, 2, 3. */
const DONE: [string, (call: number) => unknown][] = [
	["true", (call) => (call <= 3 ? { done: false, value: call } : { done: true, value: undefined })],
	["1", (call) => (call <= 3 ? { done: false, value: call } : { done: 1, value: undefined })],
	[
		'"yes"',
		(call) => (call <= 3 ? { done: false, value: call } : { done: "yes", value: undefined }),
	],
	["{}", (call) => (call <= 3 ? { done: false, value: call } : { done: {}, value: undefined })],
	["0 on the way, then true", (call) => (call <= 3 ? { done: 0, value: call } : { done: true })],
];

describe("serverFnErrors on a source step's done, read as seroval reads it", () => {
	it.each(
		DONE.flatMap(([label, step]) =>
			(["sync", "async"] as const).map((protocol) => [protocol, label, step] as const),
		),
	)(
		"a %s iterable yielding 1, 2, 3, then done %s: the same items and next calls as without the boundary",
		async (protocol, _label, step) => {
			const direct = await sent(protocol, step, false);
			const guarded = await sent(protocol, step, true);

			expect(direct).toEqual({ items: [1, 2, 3], calls: 4 });
			expect(guarded).toEqual(direct);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);
});

const INTERNAL = { message: "Internal server error", code: "INTERNAL", status: 500 };

/** A generator object whose `next` counts its calls. */
function counted(rows: Iterator<unknown>): { rows: Iterator<unknown>; calls: () => number } {
	let calls = 0;
	const next = rows.next.bind(rows);
	Object.defineProperty(rows, "next", {
		value: (...args: [] | [unknown]) => {
			calls++;
			return next(...args);
		},
		configurable: true,
		writable: true,
	});
	return { rows, calls: () => calls };
}

/** A sync source that yields 1, then fails with `failure` in one way or another, more than once if it can. */
const FAILING_TWICE: [string, (failure: unknown) => { rows: unknown; calls: () => number }][] = [
	[
		"a generator yielding 1, then one item with a throwing getter",
		(failure) =>
			counted(
				(function* () {
					yield 1;
					yield withGetter({}, "x", failure);
				})(),
			),
	],
	[
		"a generator yielding 1, then two items with a throwing getter",
		(failure) =>
			counted(
				(function* () {
					yield 1;
					yield withGetter({}, "x", failure);
					yield withGetter({}, "y", failure);
				})(),
			),
	],
	[
		"an iterator whose next throws on calls 2 and 3, then ends",
		(failure) =>
			iterableOf("sync", (call) => {
				if (call === 2 || call === 3) throw failure;
				return call === 1 ? { done: false, value: 1 } : { done: true, value: undefined };
			}),
	],
	[
		"an iterator whose next throws from call 2 on",
		(failure) =>
			iterableOf("sync", (call) => {
				if (call >= 2) throw failure;
				return { done: false, value: 1 };
			}),
	],
];

describe("serverFnErrors on a sync iterable that would fail more than once", () => {
	it.each(FAILING_TWICE)(
		"%s, with an Error: the client reads 1, then the 500 INTERNAL AppError; one record; next is not called after the failure",
		async (_form, make) => {
			const { rows, calls } = make(new Error(LEAK));
			const { client, wire } = overTheWire(await callServerFn({ rows }));
			const got = viaSyncIterable((client as Bag).rows);
			const sentWire = await wire;

			expect(got.before).toEqual([1]);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			expect(sentWire).not.toContain(DATABASE_PASSWORD);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(calls()).toBe(2);
		},
	);

	it.each(FAILING_TWICE)(
		"%s, with an AppError: the client reads 1, then the AppError whole; nothing is logged; next is not called after it",
		async (_form, make) => {
			const { rows, calls } = make(new AppError("Taken", "CONFLICT", 409, "email"));
			const { client, wire } = overTheWire(await callServerFn({ rows }));
			const got = viaSyncIterable((client as Bag).rows);
			await wire;

			expect(got.before).toEqual([1]);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ message: "Taken", code: "CONFLICT", requestId: CF_RAY });
			expect(errorSpy).not.toHaveBeenCalled();
			expect(calls()).toBe(2);
		},
	);

	it("after the failure, the wrapper on the server is finished: next and return answer done, throw throws, the source is not called", async () => {
		const { rows, calls } = FAILING_TWICE[1]?.[1](new Error(LEAK)) ?? expect.fail("no row");
		const wrapper = ((await callServerFn({ rows })).result as Bag).rows as Generator<unknown>;

		expect(wrapper.next()).toEqual({ done: false, value: 1 });
		expect(() => wrapper.next()).toThrow(AppError);
		expect(wrapper.next()).toEqual({ done: true, value: undefined });
		expect(wrapper.return("early")).toEqual({ done: true, value: "early" });
		expect(() => wrapper.throw(new AppError("Mine", "CONFLICT", 409))).toThrow("Mine");
		expect(calls()).toBe(2);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

/** What `[protocol]()` returns in each row: an iterator whose reading fails, or no iterator at all. */
const MADE: [string, (failure: unknown) => unknown][] = [
	[
		"an iterator with a throwing get return()",
		(failure) => withGetter({ next: () => ({ done: true, value: undefined }) }, "return", failure),
	],
	[
		"an iterator with a throwing get throw()",
		(failure) => withGetter({ next: () => ({ done: true, value: undefined }) }, "throw", failure),
	],
	["undefined", () => undefined],
	["null", () => null],
];

describe("serverFnErrors on a failure while a guarded iterable makes its iterator", () => {
	it.each(
		MADE.flatMap(([label, made]) =>
			(["sync", "async"] as const).map((protocol) => [protocol, label, made] as const),
		),
	)(
		"a %s iterable whose iterator is %s: sending fails with the 500 INTERNAL AppError, never the message, one record",
		async (protocol, _label, made) => {
			const symbol = protocol === "sync" ? Symbol.iterator : Symbol.asyncIterator;
			const rows = { [symbol]: () => made(new Error(LEAK)) };
			const failure = serializationFailureOf(await callServerFn({ rows }));
			const { wire, client } = await sentFor(failure);

			expect(client).toBeInstanceOf(AppError);
			expect(client).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			expect(wire).not.toContain("Failed query");
			expect(wire).not.toContain(DATABASE_PASSWORD);
			expect(errorSpy).toHaveBeenCalledTimes(1);
		},
	);

	it.each(["sync", "async"] as const)(
		"a %s iterable whose iterator's get return() throws an AppError: sending fails with it whole, with requestId, not logged",
		async (protocol) => {
			const symbol = protocol === "sync" ? Symbol.iterator : Symbol.asyncIterator;
			const taken = new AppError("Taken", "CONFLICT", 409, "email");
			const rows = { [symbol]: () => MADE[0]?.[1](taken) };
			const failure = serializationFailureOf(await callServerFn({ rows }));
			const { client } = await sentFor(failure);

			expect(failure).toBe(taken);
			expect(client).toMatchObject({ message: "Taken", code: "CONFLICT", requestId: CF_RAY });
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);
});

/** Each form a source whose walk fails can take: a plain object decides the rule, the iterables follow it. */
const BROKEN_FORMS: [string, () => object][] = [
	["a plain object", () => ({})],
	["a sync generator", () => (function* () {})()],
	["an async generator", () => (async function* () {})()],
];

/** What fails in its walk: a getter the walk reads. */
const BROKEN_SLOTS: [string, PropertyKey][] = [
	["an own getter total", "total"],
	["a getter Symbol.toStringTag", Symbol.toStringTag],
];

/** Two places a result reaches one value from, after the boundary ran, and where the client reads each. */
const TWO_PLACES: [string, (bad: object) => unknown, (client: unknown) => Promise<unknown[]>][] = [
	[
		"two promises resolving to it",
		(bad) => ({ a: Promise.resolve(bad), b: Promise.resolve(bad) }),
		async (client) => [
			(await viaPromise((client as Bag).a)).failure,
			(await viaPromise((client as Bag).b)).failure,
		],
	],
	[
		"a sync iterable's item, then a promise resolving to it",
		(bad) => ({
			rows: {
				*[Symbol.iterator]() {
					yield bad;
				},
			},
			later: Promise.resolve(bad),
		}),
		async (client) => [
			viaSyncIterable((client as Bag).rows).failure,
			(await viaPromise((client as Bag).later)).failure,
		],
	],
];

describe("serverFnErrors on a source whose wrapper could not be built, reached twice", () => {
	it.each(
		BROKEN_FORMS.flatMap(([form, make]) =>
			BROKEN_SLOTS.flatMap(([slot, key]) =>
				TWO_PLACES.map(
					([places, result, read]) => [form, slot, places, make, key, result, read] as const,
				),
			),
		),
	)(
		"%s with %s, reached through %s: both places fail with the 500 INTERNAL AppError, one record each, as a plain object does",
		async (_form, _slot, _places, make, key, result, read) => {
			const bad = withGetter(make(), key, new Error(LEAK));
			const { client, wire } = overTheWire(await callServerFn(result(bad)));
			const failures = await read(client);
			const sentWire = await wire;

			for (const failure of failures) {
				expect(failure).toBeInstanceOf(AppError);
				expect(failure).toMatchObject({ ...INTERNAL, requestId: CF_RAY });
			}
			expect(sentWire).not.toContain(DATABASE_PASSWORD);
			expect(errorSpy).toHaveBeenCalledTimes(2);
		},
	);
});

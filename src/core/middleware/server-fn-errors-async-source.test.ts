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
	rejectSoon,
	sentFor,
	serializationFailureOf,
	viaIterable,
	viaPromise,
	viaSyncIterable,
	withGetter,
} from "./server-fn-call.fixture";

// The wrapper of an async iterable gives what its source gives without the
// boundary, failures replaced by the boundary's answer (#57). seroval decides
// the right answer where the issue's table says so: it calls `Symbol.iterator`
// on the source itself, and sends whatever passes `Array.isArray` as an array.
// Each row's right answer is what `overTheWire({ result: value })`, the value
// sent without the boundary, reads back, or the issue's "Must be" column.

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

const INTERNAL = {
	message: "Internal server error",
	code: "INTERNAL",
	status: 500,
	requestId: CF_RAY,
};

/** The first item an async iterable yields. */
async function firstItem(iterable: unknown): Promise<unknown> {
	for await (const item of iterable as AsyncIterable<unknown>) return item;
	expect.fail("the iterable yielded nothing");
}

/** A place a result can hold a value in, and where the client reads it back. */
type Position = [
	label: string,
	hold: (value: unknown) => unknown,
	read: (client: unknown) => Promise<unknown>,
];

/** The first chunk a stream gives. */
async function firstChunk(stream: unknown): Promise<unknown> {
	const { value } = await (stream as ReadableStream<unknown>).getReader().read();
	return value;
}

/** Where a value can stand: sent with the first record, or with a later one. */
const POSITIONS: Position[] = [
	["at the root", (value) => ({ rows: value }), async (client) => (client as Bag).rows],
	[
		"in what a promise resolves to",
		(value) => ({ later: Promise.resolve({ rows: value }) }),
		async (client) => ((await (client as Bag).later) as Bag).rows,
	],
	[
		"as a stream's chunk",
		(value) => ({
			chunks: new ReadableStream({
				start(controller) {
					controller.enqueue({ rows: value });
					controller.close();
				},
			}),
		}),
		async (client) => ((await firstChunk((client as Bag).chunks)) as Bag).rows,
	],
];

/**
 * One more later position, for a value that is no async iterable: seroval
 * itself delivers none as an async iterable's item (a probe without the
 * boundary read no item, its client failing with `Malformed node type "4"`).
 */
const AS_ASYNC_ITEM: Position = [
	"as an async iterable's item",
	(value) => ({
		pages: (async function* () {
			yield { rows: value };
		})(),
	}),
	async (client) => ((await firstItem((client as Bag).pages)) as Bag).rows,
];

/** What the client reads at `position` when the handler returns `make()`: through the boundary, and without it. */
async function bothWays(
	position: Position,
	make: () => unknown,
): Promise<{ guarded: unknown; raw: unknown }> {
	const [, hold, read] = position;
	const guarded = overTheWire(await callServerFn(hold(make())));
	const raw = overTheWire({ result: hold(make()) });
	const values = { guarded: await read(guarded.client), raw: await read(raw.client) };
	await guarded.wire;
	await raw.wire;
	return values;
}

const ROWS: Bag[] = [{ n: 1 }, { n: 2 }];

/** Rows in a private field, read either way, as a class over a database cursor might keep them. */
class PrivateRows {
	#rows: Bag[];
	#fails: boolean;
	/** With `fails`, its sync iterator throws `LEAK` after the first row. */
	constructor(rows: Bag[], fails = false) {
		this.#rows = rows;
		this.#fails = fails;
	}
	*[Symbol.iterator]() {
		if (!this.#fails) return yield* this.#rows;
		yield this.#rows[0];
		throw new Error(LEAK);
	}
	async *[Symbol.asyncIterator]() {
		yield* this.#rows;
	}
}

/** What a client reads from `value` through each of its iterators. */
async function bothIterators(value: unknown): Promise<{ sync: unknown[]; async: unknown[] }> {
	const items: unknown[] = [];
	for await (const item of value as AsyncIterable<unknown>) items.push(item);
	return { sync: Array.from(value as Iterable<unknown>), async: items };
}

describe("row 1: a class instance with Symbol.iterator and Symbol.asyncIterator, its rows in #rows", () => {
	it.each(POSITIONS)(
		"%s: both iterators read back the rows they read without the boundary, no failure, no record",
		async (...position) => {
			const { guarded, raw } = await bothWays(position, () => new PrivateRows(ROWS));

			expect(await bothIterators(raw)).toEqual({ sync: ROWS, async: ROWS });
			expect(await bothIterators(guarded)).toEqual({ sync: ROWS, async: ROWS });
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it("a throw from its Symbol.iterator reaches the client as the 500 INTERNAL AppError, never the message, one record", async () => {
		const { client, wire } = overTheWire(await callServerFn({ rows: new PrivateRows(ROWS, true) }));
		const { before, failure } = viaSyncIterable((client as Bag).rows);

		expect(before).toEqual([{ n: 1 }]);
		expect(failure).toBeInstanceOf(AppError);
		expect(failure).toMatchObject(INTERNAL);
		expect(await wire).not.toContain(DATABASE_PASSWORD);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

/** An array of two rows that also has `Symbol.asyncIterator`. */
function asyncIterableArray(): unknown[] {
	const rows: unknown[] = [{ n: 1 }, { n: 2 }];
	return Object.assign(rows, {
		async *[Symbol.asyncIterator]() {
			yield* rows.values();
		},
	});
}

describe("row 2: an array that also has Symbol.asyncIterator", () => {
	it.each([...POSITIONS, AS_ASYNC_ITEM])(
		"%s: the client reads an array of the same elements",
		async (...position) => {
			const { guarded, raw } = await bothWays(position, asyncIterableArray);

			expect(Array.isArray(raw)).toBe(true);
			expect(Array.isArray(guarded)).toBe(true);
			expect(guarded).toEqual(raw);
			expect(guarded).toEqual([{ n: 1 }, { n: 2 }]);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it("its elements are walked: a rejecting one fails with the 500 INTERNAL AppError, never the message, one record", async () => {
		const rows = Object.assign([{ n: 1 }, rejectSoon(new Error(LEAK))], {
			async *[Symbol.asyncIterator]() {
				yield* rows.values();
			},
		});
		const { client, wire } = overTheWire(await callServerFn({ rows }));
		const read = (client as Bag).rows as unknown[];
		const { failure } = await viaPromise(read[1]);

		expect(Array.isArray(read)).toBe(true);
		expect(read[0]).toEqual({ n: 1 });
		expect(failure).toBeInstanceOf(AppError);
		expect(failure).toMatchObject(INTERNAL);
		expect(await wire).not.toContain(DATABASE_PASSWORD);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

/** An async generator over two rows whose `finally` records itself and closes a cursor, which throws `failure`, if given. */
function disposableRows(events: string[], failure?: unknown): AsyncGenerator<Bag> {
	const close = (): void => {
		if (failure !== undefined) throw failure;
	};
	return (async function* () {
		try {
			yield* ROWS;
		} finally {
			events.push("finally");
			close();
		}
	})();
}

/** An async iterable with an `asyncDispose` of its own that reads a private field: it works only on the source. */
class DisposableRows {
	#events: string[];
	constructor(events: string[]) {
		this.#events = events;
	}
	async *[Symbol.asyncIterator]() {
		yield* ROWS;
	}
	async [Symbol.asyncDispose]() {
		this.#events.push("disposed");
	}
}

/** What the boundary gives another server function on the server for `rows`. */
async function wrapperOf(rows: unknown): Promise<Bag> {
	const { result } = await callServerFn({ rows });
	return (result as Bag).rows as Bag;
}

describe("row 3: Symbol.asyncDispose", () => {
	it("an async generator another server function takes with `await using`: leaving the block reaches the generator's own, no record", async () => {
		const events: string[] = [];
		const rows = disposableRows(events);
		{
			await using taken = (await wrapperOf(rows)) as unknown as AsyncGenerator<Bag>;
			expect(await taken.next()).toEqual({ done: false, value: { n: 1 } });
			expect(events).toEqual([]);
		}

		expect(events).toEqual(["finally"]);
		expect(await rows.next()).toEqual({ done: true, value: undefined });
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it.each([
		["an async generator", true, () => disposableRows([])],
		["a class instance with an asyncDispose method", true, () => new DisposableRows([])],
		[
			"a plain async iterable",
			false,
			() => ({
				async *[Symbol.asyncIterator]() {
					yield* ROWS;
				},
			}),
		],
	] as const)("%s: the wrapper has Symbol.asyncDispose: %s", async (_label, has, make) => {
		const wrapper = (await wrapperOf(make())) as Record<symbol, unknown>;

		expect(Symbol.asyncDispose in wrapper).toBe(has);
		expect(typeof wrapper[Symbol.asyncDispose]).toBe(has ? "function" : "undefined");
	});

	it("a class instance's asyncDispose is called on the instance, so its private field reads", async () => {
		const events: string[] = [];
		const wrapper = (await wrapperOf(new DisposableRows(events))) as unknown as AsyncDisposable;
		await wrapper[Symbol.asyncDispose]();

		expect(events).toEqual(["disposed"]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("a throw while the source is disposed rejects with the 500 INTERNAL AppError, never the message, one record", async () => {
		const events: string[] = [];
		const rows = disposableRows(events, new Error(LEAK));
		const wrapper = (await wrapperOf(rows)) as unknown as AsyncGenerator<Bag> & AsyncDisposable;
		await wrapper.next();
		const failure = await failureOf(wrapper[Symbol.asyncDispose]());

		expect(events).toEqual(["finally"]);
		expect(failure).toBeInstanceOf(AppError);
		expect(failure).toMatchObject(INTERNAL);
		expect(JSON.stringify(failure)).not.toContain(DATABASE_PASSWORD);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

/** A promise that resolves with `value` after `ms` milliseconds. */
function resolveSoon(value: unknown, ms: number): Promise<unknown> {
	return new Promise((resolve) => {
		setTimeout(() => resolve(value), ms);
	});
}

/** Each way making an async iterable's iterator fails: everything up to the iterator (#56). */
const MADE: [string, (failure: unknown) => unknown][] = [
	[
		"throws",
		(failure) => {
			throw failure;
		},
	],
	["is undefined", () => undefined],
	["is null", () => null],
	[
		"has a get return() that throws",
		(failure) =>
			withGetter({ next: async () => ({ done: true, value: undefined }) }, "return", failure),
	],
];

/** An async iterable whose `[Symbol.asyncIterator]()` fails as `made` says, with `failure`. */
function failingToMake(made: (failure: unknown) => unknown, failure: unknown): object {
	return { [Symbol.asyncIterator]: () => made(failure) };
}

/** Where a value is sent after the first record: a failure there can no longer fail the call. */
const LATER: Position[] = [
	...POSITIONS.filter(([label]) => label !== "at the root"),
	[
		"as a sync iterable's item, in what a promise resolves to",
		(value) => ({
			later: Promise.resolve({
				pages: {
					*[Symbol.iterator]() {
						yield { rows: value };
					},
				},
			}),
		}),
		async (client) => {
			const pages = ((await (client as Bag).later) as Bag).pages;
			const [first] = Array.from(pages as Iterable<Bag>);
			return first?.rows;
		},
	],
];

/** Where a value is sent with the first record: a failure there still fails the call (#56). */
const FIRST_RECORD: [string, (value: unknown) => unknown][] = [
	["at the root", (value) => ({ rows: value })],
	[
		"as a sync iterable's item, at the root",
		(value) => ({
			pages: {
				*[Symbol.iterator]() {
					yield { rows: value };
				},
			},
		}),
	],
];

describe("row 4: an async iterable whose [Symbol.asyncIterator]() fails, sent after the first record", () => {
	it("the row: `other` arrives, `later` resolves to an object, reading its items rejects with the 500 INTERNAL AppError, one record", async () => {
		const items = failingToMake(MADE[0]?.[1] ?? expect.fail("no form"), new Error(LEAK));
		const { client, wire } = overTheWire(
			await callServerFn({ other: resolveSoon({ n: 0 }, 5), later: Promise.resolve({ items }) }),
		);
		const sent = await wire;
		const later = await (client as Bag).later;
		const { before, failure } = await viaIterable((later as Bag).items);

		expect(await (client as Bag).other).toEqual({ n: 0 });
		expect(typeof later).toBe("object");
		expect(before).toEqual([]);
		expect(failure).toBeInstanceOf(AppError);
		expect(failure).toMatchObject(INTERNAL);
		expect(sent).not.toContain("Failed query");
		expect(sent).not.toContain(DATABASE_PASSWORD);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});

	it.each(
		MADE.flatMap(([form, made]) =>
			LATER.map(([where, hold, read]) => [form, where, made, hold, read] as const),
		),
	)(
		"one whose iterator %s, %s: the rest arrives, reading it rejects with the 500 INTERNAL AppError, never the message, one record",
		async (_form, _where, made, hold, read) => {
			const { client, wire } = overTheWire(
				await callServerFn(hold(failingToMake(made, new Error(LEAK)))),
			);
			const sent = await wire;
			const { before, failure } = await viaIterable(await read(client));

			expect(before).toEqual([]);
			expect(failure).toBeInstanceOf(AppError);
			expect(failure).toMatchObject(INTERNAL);
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(errorSpy).toHaveBeenCalledTimes(1);
		},
	);

	it.each(LATER)(
		"%s, an AppError thrown making it: reading it rejects with that AppError whole, with requestId, not logged",
		async (_where, hold, read) => {
			const taken = new AppError("Taken", "CONFLICT", 409, "email");
			const { client, wire } = overTheWire(
				await callServerFn(hold(failingToMake(MADE[0]?.[1] ?? expect.fail("no form"), taken))),
			);
			await wire;
			const { failure } = await viaIterable(await read(client));

			expect(failure).toBeInstanceOf(AppError);
			expect(failure).toMatchObject({
				message: "Taken",
				code: "CONFLICT",
				status: 409,
				requestId: CF_RAY,
			});
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it.each(
		MADE.flatMap(([form, made]) =>
			FIRST_RECORD.map(([where, hold]) => [form, where, made, hold] as const),
		),
	)(
		"one whose iterator %s, %s, sent with the first record: sending fails with the 500 INTERNAL AppError, one record, as before",
		async (_form, _where, made, hold) => {
			const failure = serializationFailureOf(
				await callServerFn(hold(failingToMake(made, new Error(LEAK)))),
			);
			const { wire, client } = await sentFor(failure);

			expect(client).toBeInstanceOf(AppError);
			expect(client).toMatchObject(INTERNAL);
			expect(wire).not.toContain(DATABASE_PASSWORD);
			expect(errorSpy).toHaveBeenCalledTimes(1);
		},
	);
});

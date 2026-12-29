import { toCrossJSONStream } from "seroval";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	LEAK,
	overTheWire,
	PLUGINS,
	viaSyncIterable,
} from "./server-fn-call.fixture";

// Which objects with a `Symbol.iterator` the walk guards as sync iterables
// (#56): those seroval reads through that method when it sends them, and none
// it sends by its class (an array, a `Map`, a `Set`, a typed array, a boxed
// string, …). Each row's answer is checked against seroval itself. And one
// sync iterable reached twice is wrapped once, so it fails once.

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

/** `target` with a `Symbol.iterator` method of its own, yielding 1 and 2. */
function withIterator<T extends object>(target: T): T {
	return Object.defineProperty(target, Symbol.iterator, {
		*value() {
			yield 1;
			yield 2;
		},
		configurable: true,
		writable: true,
	});
}

/** What seroval does when Start sends `value`: whether it calls its `Symbol.iterator`, and whether it refuses it. */
function serovalSends(value: object): { readsIterator: boolean; refused: boolean } {
	const iterate = (value as Iterable<unknown>)[Symbol.iterator];
	const sends = { readsIterator: false, refused: false };
	Object.defineProperty(value, Symbol.iterator, {
		value(this: unknown) {
			sends.readsIterator = true;
			return iterate.call(this);
		},
		configurable: true,
		writable: true,
	});
	toCrossJSONStream(
		{ v: value },
		{
			refs: new Map(),
			plugins: PLUGINS,
			onParse: () => {},
			onError: () => {
				sends.refused = true;
			},
		},
	);
	return sends;
}

/** Each typed array class this runtime has. */
const TYPED_ARRAYS = Object.getOwnPropertyNames(globalThis)
	.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)?.value)
	.filter(
		(value): value is new (length: number) => object =>
			typeof value === "function" &&
			Object.getPrototypeOf(value) === Object.getPrototypeOf(Int8Array),
	);

/**
 * The typed arrays seroval has a tag for (`getTypedArrayTag`,
 * `getBigIntTypedArrayTag`). It takes any other for a typed array too
 * (`ArrayBuffer.isView`), then refuses it: `Unknown TypedArray detected`.
 */
const SEROVAL_TYPED_ARRAYS = new Set([
	"Int8Array",
	"Int16Array",
	"Int32Array",
	"Uint8Array",
	"Uint16Array",
	"Uint32Array",
	"Uint8ClampedArray",
	"Float32Array",
	"Float64Array",
	"BigInt64Array",
	"BigUint64Array",
]);

class List extends Array<number> {}
class Dict extends Map<number, number> {}
class Members extends Set<number> {}
class Bytes extends Uint8Array {}
class Longs extends BigInt64Array {}
class View extends DataView<ArrayBuffer> {}
class Pairs {
	*[Symbol.iterator](): Generator<number> {
		yield 1;
		yield 2;
	}
}
class IterableError extends Error {
	*[Symbol.iterator](): Generator<number> {
		yield 1;
	}
}

const temporal = (globalThis as { Temporal?: { PlainDate: { from: (date: string) => object } } })
	.Temporal;

type Handling = "sent by its class" | "guarded" | "refused";

/** Each kind of object with a `Symbol.iterator` method, and how a result holding one is sent. */
const ITERABLES: [string, () => object, Handling][] = [
	["an array", () => [1, 2], "sent by its class"],
	["an array subclass", () => List.of(1, 2), "sent by its class"],
	["a Map", () => new Map([[1, 2]]), "sent by its class"],
	["a Set", () => new Set([1, 2]), "sent by its class"],
	...TYPED_ARRAYS.map((Typed): [string, () => object, Handling] => [
		`a ${Typed.name}`,
		() => new Typed(2),
		SEROVAL_TYPED_ARRAYS.has(Typed.name) ? "sent by its class" : "refused",
	]),
	["a String object", () => Object("ab"), "sent by its class"],
	["a Number object with the method", () => withIterator(Object(1)), "sent by its class"],
	["a Boolean object with the method", () => withIterator(Object(true)), "sent by its class"],
	["a BigInt object with the method", () => withIterator(Object(1n)), "sent by its class"],
	["a Date with the method", () => withIterator(new Date(0)), "sent by its class"],
	["a RegExp with the method", () => withIterator(/a/), "sent by its class"],
	["an Error with the method", () => withIterator(new Error("e")), "sent by its class"],
	["an Error subclass with the method", () => new IterableError("e"), "sent by its class"],
	[
		"an AggregateError with the method",
		() => withIterator(new AggregateError([])),
		"sent by its class",
	],
	["an ArrayBuffer with the method", () => withIterator(new ArrayBuffer(2)), "sent by its class"],
	[
		"a DataView with the method",
		() => withIterator(new DataView(new ArrayBuffer(2))),
		"sent by its class",
	],
	...(temporal === undefined
		? []
		: [
				[
					"a Temporal.PlainDate with the method",
					() => withIterator(temporal.PlainDate.from("2026-01-01")),
					"sent by its class",
				] as [string, () => object, Handling],
			]),
	["a plain object with the method", () => withIterator({}), "guarded"],
	["a null-prototype object with the method", () => withIterator(Object.create(null)), "guarded"],
	["a generator object", () => new Pairs()[Symbol.iterator](), "guarded"],
	["a class instance with the method", () => new Pairs(), "guarded"],
	["a Map subclass", () => new Dict([[1, 2]]), "guarded"],
	["a Set subclass", () => new Members([1, 2]), "guarded"],
	["a typed array subclass", () => new Bytes(2), "sent by its class"],
	["a BigInt typed array subclass", () => new Longs(2), "sent by its class"],
	[
		"a DataView subclass with the method",
		() => withIterator(new View(new ArrayBuffer(2))),
		"sent by its class",
	],
	[
		"a Map with a constructor property of its own",
		() => Object.assign(new Map([[1, 2]]), { constructor: Object }),
		"sent by its class",
	],
	[
		"an object made from a Map, with the method: Object.create(map)",
		() => withIterator(Object.create(new Map([[1, 2]]))),
		"guarded",
	],
	["an array iterator: [1, 2].values()", () => [1, 2].values(), "guarded"],
	["a Map iterator: map.entries()", () => new Map([[1, 2]]).entries(), "guarded"],
	["a URLSearchParams", () => new URLSearchParams("a=1&b=2"), "guarded"],
	["a Headers", () => new Headers({ a: "1" }), "guarded"],
];

describe("serverFnErrors on a result holding an object with a Symbol.iterator", () => {
	it("the table holds every typed array class of the runtime", () => {
		const names = ITERABLES.map(([label]) => label);
		for (const Typed of TYPED_ARRAYS) expect(names).toContain(`a ${Typed.name}`);
		expect(TYPED_ARRAYS.length).toBeGreaterThanOrEqual(SEROVAL_TYPED_ARRAYS.size);
	});

	it.each(ITERABLES.map(([label, make, handling]) => [label, handling, make] as const))(
		"%s is %s, as seroval sends it",
		async (_label, handling, make) => {
			const value = make();
			const returned = (await callServerFn({ v: value })).result as Bag;

			expect(serovalSends(make())).toEqual({
				readsIterator: handling === "guarded",
				refused: handling === "refused",
			});
			if (handling !== "guarded") {
				// Left as it is: what seroval does with it, a refusal too, is not the boundary's.
				expect(returned.v).toBe(value);
				return;
			}
			expect(returned.v).not.toBe(value);
			const guarded = overTheWire({ result: { v: returned.v } }).client as Bag;
			const direct = overTheWire({ result: { v: make() } }).client as Bag;
			expect([...(guarded.v as Iterable<unknown>)]).toEqual([...(direct.v as Iterable<unknown>)]);
		},
	);

	it("a string in a result is sent as it is", async () => {
		const returned = await callServerFn({ v: "ab" });
		expect((returned.result as Bag).v).toBe("ab");
	});
});

/** A generator object that yields 1, then throws the leak; `extra` lands on it. */
function failingRows(extra: (rows: Bag) => void = () => {}): Bag {
	const rows = (function* () {
		yield 1;
		throw new Error(LEAK);
	})() as unknown as Bag;
	extra(rows);
	return rows;
}

/** A result that reaches one sync iterable twice, and the two places the client finds it. */
const TWICE: [string, () => unknown, (client: unknown) => [unknown, unknown]][] = [
	[
		"in two slots: { a: rows, b: [rows] }",
		() => {
			const rows = failingRows();
			return { a: rows, b: [rows] };
		},
		(client) => [(client as Bag).a, ((client as Bag).b as unknown[])[0]],
	],
	[
		"through its own property: rows.self = rows",
		() => ({ rows: failingRows((rows) => Object.assign(rows, { self: rows })) }),
		(client) => {
			const rows = (client as Bag).rows as Bag;
			return [rows, rows.self];
		},
	],
	[
		"through an object its property holds: rows.box = { rows }",
		() => ({ rows: failingRows((rows) => Object.assign(rows, { box: { rows } })) }),
		(client) => {
			const rows = (client as Bag).rows as Bag;
			return [rows, (rows.box as Bag).rows];
		},
	],
];

describe("serverFnErrors on one sync iterable reached twice", () => {
	it.each(TWICE)(
		"%s: one wrapper, read once, so one record; the client finds one object",
		async (_where, result, places) => {
			const returned = await callServerFn(result());
			const [first, second] = places(returned.result);
			const { client, wire } = overTheWire(returned);
			const [mine, again] = places(client);
			const got = viaSyncIterable(mine);
			await wire;

			expect(first).toBe(second);
			expect(mine).toBe(again);
			expect(got.before).toEqual([1]);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ code: "INTERNAL", requestId: CF_RAY });
			expect(errorSpy).toHaveBeenCalledTimes(1);
		},
	);

	it("yielding itself: its item is its own wrapper, and it fails once", async () => {
		const rows: Bag = {
			*[Symbol.iterator]() {
				yield rows;
				throw new Error(LEAK);
			},
		};
		const { client, wire } = overTheWire(await callServerFn({ rows }));
		const mine = (client as Bag).rows;
		const got = viaSyncIterable(mine);
		await wire;

		// By identity: `toEqual` would iterate `mine`, which throws.
		expect(got.before).toHaveLength(1);
		expect(got.before[0]).toBe(mine);
		expect(got.failure).toMatchObject({ code: "INTERNAL", requestId: CF_RAY });
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

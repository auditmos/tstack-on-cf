import { RawStream } from "@tanstack/react-start";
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
	runBoundary,
	viaPromise,
} from "./server-fn-call.fixture";

// How far `serverFnErrors` reaches into a server function's result for a
// promise, async iterable or ReadableStream to guard (#52): arrays, plain
// objects, `Map` values and `Set` members, through cycles, and nothing else;
// and that a guarded stream or iterator still lets its reader stop its source.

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

/** A cyclic result holding one promise that fails, and where the client finds its copy. */
interface Cycle {
	result: (later: Promise<never>) => unknown;
	later: (client: unknown) => unknown;
}

const CYCLES: [string, Cycle][] = [
	[
		"an object holding itself",
		{
			result: (later) => {
				const root: Bag = { later };
				root.self = root;
				return root;
			},
			later: (client) => ((client as Bag).self as Bag).later,
		},
	],
	[
		"an array holding itself",
		{
			result: (later) => {
				const root: unknown[] = [later];
				root.push(root);
				return root;
			},
			later: (client) => ((client as unknown[])[1] as unknown[])[0],
		},
	],
	[
		"a Map holding itself as a value",
		{
			result: (later) => {
				const root = new Map<string, unknown>([["later", later]]);
				root.set("self", root);
				return root;
			},
			later: (client) =>
				((client as Map<string, unknown>).get("self") as Map<string, unknown>).get("later"),
		},
	],
	[
		"a Set holding itself as a member",
		{
			result: (later) => {
				const root = new Set<unknown>([later]);
				root.add(root);
				return root;
			},
			later: (client) => [...(client as Set<unknown>)].find((member) => member instanceof Promise),
		},
	],
	[
		"two objects holding each other, the promise on the one reached back",
		{
			result: (later) => {
				const root: Bag = { child: {}, later };
				(root.child as Bag).parent = root;
				return { child: root.child };
			},
			later: (client) => (((client as Bag).child as Bag).parent as Bag).later,
		},
	],
	[
		"an async iterable whose property holds itself",
		{
			result: (later) => {
				const items = Object.assign((async function* () {})(), { later }) as unknown as Bag;
				items.self = items;
				return { items };
			},
			later: (client) => (((client as Bag).items as Bag).self as Bag).later,
		},
	],
];

describe("serverFnErrors walking a result with a reference cycle", () => {
	it.each(CYCLES)(
		"%s: no stack overflow, the client reads the 500 INTERNAL AppError, one record",
		async (_shape, { result, later }) => {
			const { client, wire } = overTheWire(await callServerFn(result(rejectSoon(new Error(LEAK)))));
			const got = await viaPromise(later(client));
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({ code: "INTERNAL", status: 500, requestId: CF_RAY });
			expect(errorSpy).toHaveBeenCalledTimes(1);
		},
	);
});

class Box {
	constructor(readonly later: Promise<unknown>) {}
}

/** A promise that rejected and is already handled, so only a reader that awaits it sees it. */
function rejectedQuietly(): Promise<unknown> {
	const later = Promise.reject(new Error(LEAK));
	later.catch(() => undefined);
	return later;
}

const NOTHING_TO_WRAP: [string, () => unknown][] = [
	["nothing (undefined)", () => undefined],
	["null", () => null],
	["a number", () => 42],
	["a string", () => "done"],
	[
		"plain data in arrays, objects, Maps and Sets",
		() => ({
			list: [1, { a: "b" }, [new Date(0)]],
			byKey: new Map([["k", { v: 1 }]]),
			members: new Set([1, "two"]),
		}),
	],
	[
		"a cycle with nothing to wrap",
		() => {
			const root: Bag = { list: [] };
			(root.list as unknown[]).push(root, new Map([["root", root]]));
			return root;
		},
	],
	["a Response, its body a stream", () => new Response(new ReadableStream())],
	["an Error returned as a value", () => new Error(LEAK)],
	["a class instance holding a rejected promise", () => new Box(rejectedQuietly())],
	[
		"a class instance holding a rejected promise, in an object",
		() => ({ box: new Box(rejectedQuietly()) }),
	],
	["a Map whose key is a promise", () => new Map([[rejectedQuietly(), "value"]])],
	["a RawStream", () => ({ raw: new RawStream(new ReadableStream<Uint8Array>()) })],
];

type Keyed = Record<PropertyKey, unknown>;

// Round 2, finding 4: a copy keeps every property seroval sends of the
// original. Its `parseProperties` sends the enumerable string keys and four
// well-known symbols: `Symbol.iterator`, `Symbol.asyncIterator`,
// `Symbol.toStringTag` and `Symbol.isConcatSpreadable`.
const SENT_SYMBOLS: [string, Keyed, (rows: unknown) => unknown, unknown][] = [
	[
		"Symbol.iterator",
		{
			*[Symbol.iterator]() {
				yield "a";
				yield "b";
			},
		},
		(rows) => [...(rows as Iterable<unknown>)],
		["a", "b"],
	],
	[
		"Symbol.toStringTag",
		{ [Symbol.toStringTag]: "Rows" },
		(rows) => Object.prototype.toString.call(rows),
		"[object Rows]",
	],
	[
		"Symbol.isConcatSpreadable",
		{ [Symbol.isConcatSpreadable]: true },
		(rows) => (rows as Keyed)[Symbol.isConcatSpreadable],
		true,
	],
];

const SYMBOL_HOLDERS: [string, (symbols: Keyed) => unknown][] = [
	["a plain object beside a promise", (symbols) => ({ total: Promise.resolve(3), ...symbols })],
	[
		"an object that is also an async iterable",
		// Defined, not assigned: an async generator's inherited `Symbol.toStringTag` is read-only.
		(symbols) =>
			Object.defineProperties(
				(async function* () {
					yield 1;
				})(),
				Object.getOwnPropertyDescriptors(symbols),
			),
	],
];

describe("serverFnErrors copying an object that holds a source", () => {
	it.each(
		SENT_SYMBOLS.flatMap(([symbol, symbols, probe, expected]) =>
			SYMBOL_HOLDERS.map(
				([holder, make]) => [symbol, holder, symbols, make, probe, expected] as const,
			),
		),
	)(
		"%s on %s: the client reads it as it does without the boundary",
		async (_symbol, _holder, symbols, make, probe, expected) => {
			const guarded = overTheWire(await callServerFn({ rows: make(symbols) }));
			const unguarded = overTheWire({ result: { rows: make(symbols) } });
			await Promise.all([guarded.wire, unguarded.wire]);
			const got = probe((guarded.client as Bag).rows);

			expect(got).toEqual(expected);
			expect(got).toEqual(probe((unguarded.client as Bag).rows));
		},
	);
});

describe("serverFnErrors walking one object referenced many times", () => {
	it("walks an array holding one object 30 000 times in under 500 ms, and wraps its promise once", async () => {
		const shared = { later: rejectSoon(new Error(LEAK)) };
		const list = new Array<unknown>(30_000).fill(shared);
		const started = performance.now();
		const returned = await callServerFn({ list });
		const took = performance.now() - started;
		const [first, last] = [
			(returned.result as { list: Bag[] }).list[0],
			(returned.result as { list: Bag[] }).list[29_999],
		];
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(took).toBeLessThan(500);
		expect(first).toBe(last);
		expect(first?.later).not.toBe(shared.later);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});
});

describe("serverFnErrors on a result with nothing to wrap", () => {
	it.each(NOTHING_TO_WRAP)(
		"%s: the boundary returns Start's context object, the value unchanged, and logs nothing",
		async (_label, make) => {
			const value = make();
			const given = { context: {}, sendContext: {}, result: value } as Returned;
			const returned = await runBoundary(given);
			await new Promise((resolve) => setTimeout(resolve, 5));

			expect(returned).toBe(given);
			expect(returned.result).toBe(value);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it("leaves the promise a class instance holds as it was: the handler's own, rejecting with the raw error", async () => {
		const box = new Box(rejectedQuietly());
		const returned = await runBoundary({ context: {}, result: { box } } as Returned);

		expect((returned.result as { box: Box }).box).toBe(box);
		expect(await failureOf(box.later)).toMatchObject({ message: LEAK });
	});
});

describe("serverFnErrors and a reader that stops early", () => {
	/** A stream that enqueues a chunk on every pull, with `cancel` spied on. */
	function endlessStream(): { stream: ReadableStream<number>; cancel: ReturnType<typeof vi.fn> } {
		const cancel = vi.fn();
		let next = 0;
		const stream = new ReadableStream<number>({
			pull: (controller) => controller.enqueue(next++),
			cancel,
		});
		return { stream, cancel };
	}

	it("cancelling the wrapped stream before reading calls the source's cancel with the reason", async () => {
		const { stream, cancel } = endlessStream();
		const returned = await callServerFn({ stream });
		await ((returned.result as Bag).stream as ReadableStream).cancel("gone");

		expect(cancel).toHaveBeenCalledTimes(1);
		expect(cancel).toHaveBeenCalledWith("gone");
	});

	it("cancelling the wrapped stream after a read calls the source's cancel with the reason", async () => {
		const { stream, cancel } = endlessStream();
		const returned = await callServerFn({ stream });
		const reader = ((returned.result as Bag).stream as ReadableStream).getReader();

		expect(await reader.read()).toEqual({ done: false, value: 0 });
		await reader.cancel("gone");
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(cancel).toHaveBeenCalledWith("gone");
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("ending the wrapped iterator early calls the source's return", async () => {
		const sourceReturn = vi.fn(async () => ({ done: true as const, value: undefined }));
		let next = 0;
		const items = {
			[Symbol.asyncIterator]: () => ({
				next: async () => ({ done: false as const, value: next++ }),
				return: sourceReturn,
			}),
		};
		const returned = await callServerFn({ items });
		const seen: unknown[] = [];
		for await (const item of (returned.result as Bag).items as AsyncIterable<unknown>) {
			seen.push(item);
			if (seen.length === 2) break;
		}

		expect(seen).toEqual([0, 1]);
		expect(sourceReturn).toHaveBeenCalledTimes(1);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("a wrapped iterator that runs to its end does not call the source's return", async () => {
		const sourceReturn = vi.fn();
		const iterator = (async function* () {
			yield 1;
		})();
		const spied = {
			[Symbol.asyncIterator]: () => ({ next: () => iterator.next(), return: sourceReturn }),
		};
		const returned = await callServerFn({ items: spied });
		const seen: unknown[] = [];
		for await (const item of (returned.result as Bag).items as AsyncIterable<unknown>)
			seen.push(item);

		expect(seen).toEqual([1]);
		expect(sourceReturn).not.toHaveBeenCalled();
	});
});

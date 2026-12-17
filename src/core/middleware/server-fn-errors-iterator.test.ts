import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { toCrossJSONStream } from "seroval";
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
} from "./server-fn-call.fixture";
import { appErrorAdapter } from "./server-fn-errors";

// How a guarded async iterable behaves as an iterator (#52, round 2): its
// items are passed on, not awaited (finding 1); ending it reaches the source at
// once, in any state (finding 2); and the wrapper of an async generator keeps
// `next`, `return` and `throw` for a caller on the server (finding 5). The
// right answer in each row is what the source gives without the boundary.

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

/** The one record `console.error` was called with. */
function loggedRecord(): Record<string, unknown> {
	expect(errorSpy).toHaveBeenCalledTimes(1);
	const [raw] = errorSpy.mock.calls[0] ?? [];
	return JSON.parse(raw as string) as Record<string, unknown>;
}

/**
 * An async iterable over `items`, each made when its step is taken, that
 * returns what `returned` makes. Hand-written, as an async generator's `yield`
 * would await a promise item rather than pass it on.
 */
function listOf(items: (() => unknown)[], returned: () => unknown): AsyncIterable<unknown> {
	return {
		[Symbol.asyncIterator]: () => {
			let index = 0;
			return {
				next: async () => {
					const make = items[index++];
					return make === undefined
						? { done: true, value: returned() }
						: { done: false, value: make() };
				},
			};
		},
	};
}

/** A promise item, settled: what it resolved to or rejected with. */
async function settled(value: unknown): Promise<unknown> {
	if (!(value instanceof Promise)) return value;
	try {
		return { resolved: await value };
	} catch (failure) {
		return { rejected: failure };
	}
}

/** Every step a reader takes over `iterable` to its end, each promise in it settled. */
async function stepsOf(iterable: unknown): Promise<unknown[]> {
	const iterator = (iterable as AsyncIterable<unknown>)[Symbol.asyncIterator]();
	const steps: unknown[] = [];
	for (;;) {
		const step = await iterator.next();
		steps.push({ done: step.done === true, value: await settled(step.value) });
		if (step.done) return steps;
	}
}

const POSITIONS: [string, number | "returned"][] = [
	["the first item", 0],
	["a middle item", 1],
	["the return value", "returned"],
];

const OUTCOMES: [string, () => Promise<unknown>, unknown][] = [
	["resolves", async () => "two", { resolved: "two" }],
	[
		"rejects",
		() => rejectSoon(new Error(LEAK)),
		{ rejected: expect.objectContaining(INTERNAL) as unknown },
	],
];

describe("serverFnErrors on an async iterable whose item is a promise", () => {
	it.each(
		POSITIONS.flatMap(([position, at]) =>
			OUTCOMES.map(([outcome, make, read]) => [position, outcome, at, make, read] as const),
		),
	)(
		"%s is a promise that %s: the client gets it as a promise, and every later step",
		async (_position, outcome, at, make, read) => {
			const plain = [() => 1, () => 2, () => 3];
			const items = plain.map((item, index) => (index === at ? make : item));
			const source = () => listOf(items, at === "returned" ? make : () => "end");
			const { client, wire } = overTheWire(await callServerFn({ items: source() }));
			const steps = await stepsOf((client as Bag).items);
			const sent = await wire;

			const expected = [1, 2, 3].map((item, index) => ({
				done: false,
				value: index === at ? read : item,
			}));
			expected.push({ done: true, value: at === "returned" ? read : "end" });
			expect(steps).toEqual(expected);
			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			if (outcome === "rejects") {
				expect(loggedRecord()).toMatchObject({ requestId: CF_RAY });
				return;
			}
			const unguarded = overTheWire({ result: { items: source() } });
			expect(steps).toEqual(await stepsOf((unguarded.client as Bag).items));
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);
});

/**
 * A subscription-like source: `next()` waits for an event; `return()` ends it
 * and settles a waiting `next()`, as a source that cleans up would.
 */
function subscription() {
	type Step = IteratorResult<number, undefined>;
	const sourceReturn = vi.fn();
	const queued: Step[] = [];
	let waiting: ((step: Step) => void) | undefined;
	let count = 0;
	const deliver = (step: Step) => {
		const waiter = waiting;
		waiting = undefined;
		if (waiter) waiter(step);
		else queued.push(step);
	};
	const iterator = {
		next: () => {
			const step = queued.shift();
			if (step) return Promise.resolve(step);
			return new Promise<Step>((resolve) => {
				waiting = resolve;
			});
		},
		return: async (value?: unknown) => {
			sourceReturn(value);
			if (waiting) deliver({ done: true, value: undefined });
			return { done: true as const, value };
		},
	};
	return {
		iterator,
		sourceReturn,
		emit: () => deliver({ done: false, value: count++ }),
		end: () => deliver({ done: true, value: undefined }),
	};
}

type Subscription = ReturnType<typeof subscription>;

const SOURCE_SHAPES: [string, (sub: Subscription) => AsyncIterable<number>][] = [
	["an iterable that makes an iterator", (sub) => ({ [Symbol.asyncIterator]: () => sub.iterator })],
	[
		"an iterator that is its own iterable, its methods not enumerable as an async generator's",
		(sub) => {
			const own = Object.defineProperties(
				{},
				{
					next: { value: sub.iterator.next },
					return: { value: sub.iterator.return },
					[Symbol.asyncIterator]: { value: () => own },
				},
			) as AsyncIterable<number>;
			return own;
		},
	],
];

/** Fails the test unless every one of `promises` settles within 200 ms. */
async function settleWithin(promises: Promise<unknown>[]): Promise<void> {
	const timeout = new Promise((_resolve, reject) => {
		setTimeout(() => reject(new TypeError("did not settle within 200 ms")), 200);
	});
	await Promise.race([Promise.allSettled(promises), timeout]);
}

/** Lets pending promise jobs and timers of 0 ms run. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Serializes `value` as Start does, giving the `dispose` Start calls when the response is cancelled, and a promise of the end. */
function serializing(value: unknown): { dispose: () => void; done: Promise<void> } {
	const plugins = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];
	let dispose: () => void = () => undefined;
	const done = new Promise<void>((resolve, reject) => {
		dispose = toCrossJSONStream(
			{ result: value, error: undefined, context: {} },
			{ refs: new Map(), plugins, onParse: () => undefined, onDone: resolve, onError: reject },
		);
	});
	return { dispose, done };
}

/** What a reader does to the wrapped source, and how often the source's `return` must then have been called. */
type EndingState = (
	wrapped: AsyncIterable<number>,
	sub: Subscription,
	returned: { result: unknown },
) => Promise<number>;

const ENDING_STATES: [string, EndingState][] = [
	[
		"return() with the wrapper suspended at an item",
		async (wrapped, sub) => {
			const iterator = wrapped[Symbol.asyncIterator]();
			const step = iterator.next();
			sub.emit();
			await step;
			await settleWithin([iterator.return?.() ?? Promise.resolve()]);
			return 1;
		},
	],
	[
		"return() with a next() pending, the source waiting for its event",
		async (wrapped, sub) => {
			const iterator = wrapped[Symbol.asyncIterator]();
			const step = iterator.next();
			const ended = iterator.return?.() ?? Promise.resolve();
			expect(sub.sourceReturn).toHaveBeenCalledTimes(1);
			await settleWithin([step, ended]);
			return 1;
		},
	],
	[
		"return() before any next()",
		async (wrapped) => {
			const iterator = wrapped[Symbol.asyncIterator]();
			await settleWithin([iterator.return?.() ?? Promise.resolve()]);
			return 1;
		},
	],
	[
		"seroval's dispose while the source waits (Start's cancelled response)",
		async (_wrapped, _sub, returned) => {
			const { dispose } = serializing(returned.result);
			await tick();
			dispose();
			await tick();
			return 1;
		},
	],
	[
		"seroval's dispose after the source finished",
		async (_wrapped, sub, returned) => {
			const { dispose, done } = serializing(returned.result);
			await tick();
			sub.end();
			await done;
			dispose();
			await tick();
			return 0;
		},
	],
	[
		"a for await that runs to the end",
		async (wrapped, sub) => {
			const reading = (async () => {
				for await (const _item of wrapped) {
					// reads to the end
				}
			})();
			await tick();
			sub.end();
			await settleWithin([reading]);
			return 0;
		},
	],
];

describe("serverFnErrors and a reader that ends a wrapped iterator", () => {
	it.each(
		ENDING_STATES.flatMap(([state, act]) =>
			SOURCE_SHAPES.map(([shape, make]) => [state, shape, act, make] as const),
		),
	)(
		"%s, %s: the source's return is called as without the boundary",
		async (_state, _shape, act, make) => {
			const sub = subscription();
			const returned = await callServerFn({ items: make(sub) });
			const wrapped = (returned.result as Bag).items as AsyncIterable<number>;

			const calls = await act(wrapped, sub, returned);
			expect(sub.sourceReturn).toHaveBeenCalledTimes(calls);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);
});

/** What a caller on the server does to a wrapped async generator, and what it gets. */
type Use = (generator: AsyncGenerator<unknown, unknown, unknown>) => Promise<unknown>;

const GENERATOR_USES: [string, () => AsyncGenerator<unknown, unknown, unknown>, Use, unknown][] = [
	[
		"next(), succeeding",
		async function* () {
			yield 1;
			yield 2;
		},
		async (g) => [await g.next(), await g.next(), await g.next()],
		[
			{ done: false, value: 1 },
			{ done: false, value: 2 },
			{ done: true, value: undefined },
		],
	],
	[
		"next(), failing",
		async function* () {
			yield 1;
			throw new Error(LEAK);
		},
		async (g) => [await g.next(), await g.next()],
		"fails",
	],
	[
		"return(), succeeding",
		async function* () {
			yield 1;
			yield 2;
		},
		async (g) => [await g.next(), await g.return("early"), await g.next()],
		[
			{ done: false, value: 1 },
			{ done: true, value: "early" },
			{ done: true, value: undefined },
		],
	],
	[
		"return(), failing",
		async function* () {
			try {
				yield 1;
			} finally {
				// biome-ignore lint/correctness/noUnsafeFinally: the source under test fails while it ends
				throw new Error(LEAK);
			}
		},
		async (g) => [await g.next(), await g.return("early")],
		"fails",
	],
	[
		"throw(), succeeding",
		async function* () {
			try {
				yield 1;
			} catch {
				yield "caught";
			}
		},
		async (g) => [await g.next(), await g.throw(new Error("stop"))],
		[
			{ done: false, value: 1 },
			{ done: false, value: "caught" },
		],
	],
	[
		"throw(), failing",
		async function* () {
			yield 1;
		},
		async (g) => [await g.next(), await g.throw(new Error(LEAK))],
		"fails",
	],
	[
		"for await, succeeding",
		async function* () {
			yield 1;
			yield 2;
		},
		async (g) => {
			const items: unknown[] = [];
			for await (const item of g) items.push(item);
			return items;
		},
		[1, 2],
	],
	[
		"for await, failing",
		async function* () {
			yield 1;
			throw new Error(LEAK);
		},
		async (g) => {
			for await (const _item of g) {
				// reads until it fails
			}
		},
		"fails",
	],
];

describe("serverFnErrors on an async generator that a caller on the server steps", () => {
	it.each(GENERATOR_USES)(
		"%s: as the generator gives it, a failure as the 500 INTERNAL AppError with one record",
		async (_use, source, use, expected) => {
			const returned = await callServerFn(source(), "pGen");
			const generator = returned.result as AsyncGenerator<unknown, unknown, unknown>;

			if (expected !== "fails") {
				expect(await use(generator)).toEqual(expected);
				expect(errorSpy).not.toHaveBeenCalled();
				return;
			}
			let failure: unknown;
			try {
				await use(generator);
			} catch (caught) {
				failure = caught;
			}
			expect(failure).toBeInstanceOf(AppError);
			expect(failure).toMatchObject(INTERNAL);
			expect(loggedRecord()).toMatchObject({ requestId: CF_RAY, route: "serverFn:pGen" });
		},
	);

	it("an iterator whose own enumerable next fails: the wrapper's next is still the guarded one", async () => {
		const source = {
			next: async () => {
				throw new Error(LEAK);
			},
			[Symbol.asyncIterator]() {
				return this;
			},
		};
		const returned = await callServerFn(source, "pGen");
		const iterator = returned.result as AsyncIterator<unknown>;

		let failure: unknown;
		try {
			await iterator.next();
		} catch (caught) {
			failure = caught;
		}
		expect(failure).toBeInstanceOf(AppError);
		expect(failure).toMatchObject(INTERNAL);
		expect(loggedRecord()).toMatchObject({ requestId: CF_RAY, route: "serverFn:pGen" });
	});

	it("a server function that steps another's async generator returns what it read", async () => {
		const inner = await callServerFn(
			(async function* () {
				yield 1;
				yield 2;
			})(),
			"pGen",
		);
		const generator = inner.result as AsyncGenerator<unknown, unknown, unknown>;
		const outer = await callServerFn({ first: (await generator.next()).value }, "pOuter");

		expect(outer.result).toEqual({ first: 1 });
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import {
	type Bag,
	CF_RAY,
	callServerFn,
	DATABASE_PASSWORD,
	LEAK,
	overTheWire,
	viaIterable,
} from "./server-fn-call.fixture";

// A result holding more than one iterable (#64). seroval 1.6.7 could not send
// two values it reads through `Symbol.iterator` or `Symbol.asyncIterator` in
// one result, with or without the boundary; seroval 1.9 does. Each row goes
// through the boundary and over the wire, as Start sends and reads it.
//
// Assumptions: every item is a number or an iterable of numbers, so what the
// client reads can be compared by value; an async source that fails does so a
// timer tick after its first item, as a database call would.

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

/** A generator object over `items`. */
function* sync(...items: unknown[]): Generator<unknown> {
	yield* items;
}

/** An async generator object over `items`. */
async function* later(...items: unknown[]): AsyncGenerator<unknown> {
	for (const item of items) yield item;
}

/** Every item of a sync iterable the client read. */
const all = (iterable: unknown): unknown[] => [...(iterable as Iterable<unknown>)];

/** Every item of an async iterable the client read. */
async function allLater(iterable: unknown): Promise<unknown[]> {
	const items: unknown[] = [];
	for await (const item of iterable as AsyncIterable<unknown>) items.push(item);
	return items;
}

/** A handler's value holding several iterables, how the client reads them, and what it must read. */
const RESULTS: [string, () => Bag, (client: Bag) => unknown, unknown][] = [
	[
		"two sync iterables",
		() => ({ a: sync(1), b: sync(2) }),
		(client) => [all(client.a), all(client.b)],
		[[1], [2]],
	],
	[
		"two async iterables",
		() => ({ a: later(1), b: later(2) }),
		(client) => Promise.all([allLater(client.a), allLater(client.b)]),
		[[1], [2]],
	],
	[
		"one sync and one async iterable",
		() => ({ a: sync(1), b: later(2) }),
		async (client) => [all(client.a), await allLater(client.b)],
		[[1], [2]],
	],
	[
		"a URLSearchParams and a Headers",
		() => ({ a: new URLSearchParams("a=1"), b: new Headers({ b: "2" }) }),
		(client) => [all(client.a), all(client.b)],
		[[["a", "1"]], [["b", "2"]]],
	],
	[
		"a sync iterable that yields a generator",
		() => ({ a: sync(sync(1, 2)) }),
		(client) => all(client.a).map(all),
		[[1, 2]],
	],
	[
		"an async iterable that yields two sync iterables",
		() => ({ a: later(sync(1), sync(2)) }),
		async (client) => (await allLater(client.a)).map(all),
		[[1], [2]],
	],
	[
		"two promises that each resolve to a sync iterable",
		() => ({ a: Promise.resolve(sync(1)), b: Promise.resolve(sync(2)) }),
		async (client) => [all(await client.a), all(await client.b)],
		[[1], [2]],
	],
];

describe("serverFnErrors on a result holding more than one iterable", () => {
	it.each(RESULTS)(
		"%s: the client reads each, and nothing is logged",
		async (_label, result, read, expected) => {
			const { client, wire } = overTheWire(await callServerFn(result()));
			const got = await read(client as Bag);
			await wire;

			expect(got).toEqual(expected);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);

	it("two async iterables, the second throwing after its first item: the first reads whole, the second fails with the answer, logged once", async () => {
		const result = {
			a: later(1, 2),
			b: (async function* () {
				yield 1;
				await new Promise((resolve) => setTimeout(resolve, 1));
				throw new Error(LEAK);
			})(),
		};
		const { client, wire } = overTheWire(await callServerFn(result));
		const [first, second] = await Promise.all([
			allLater((client as Bag).a),
			viaIterable((client as Bag).b),
		]);
		const sent = await wire;

		expect(first).toEqual([1, 2]);
		expect(second.before).toEqual([1]);
		expect(second.failure).toBeInstanceOf(AppError);
		expect(second.failure).toMatchObject({
			message: "Internal server error",
			code: "INTERNAL",
			status: 500,
			requestId: CF_RAY,
		});
		expect(sent).not.toContain("Failed query");
		expect(sent).not.toContain(DATABASE_PASSWORD);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		const [raw] = errorSpy.mock.calls[0] ?? [];
		expect(JSON.parse(raw as string)).toMatchObject({
			message: "unhandled_error",
			requestId: CF_RAY,
		});
	});
});

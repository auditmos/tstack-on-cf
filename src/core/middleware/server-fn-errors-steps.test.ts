import { type MockInstance, vi } from "vitest";
import { type Bag, CF_RAY, callServerFn, overTheWire } from "./server-fn-call.fixture";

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

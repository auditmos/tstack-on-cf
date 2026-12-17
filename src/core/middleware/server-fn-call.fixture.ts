/**
 * Test harness for failures a server function's result delivers after its
 * handler returned (#52): calls `serverFnErrors` as Start does, carries what
 * it returns to a client as Start does, and holds the forms a failing source
 * can take. Nothing in the app imports it. Each test file mocks
 * `cloudflare:workers` and `getRequest` itself, as the middleware needs.
 *
 * Assumptions it encodes:
 * - Start awaits the handler, then hands the boundary its value as the
 *   `result` of the context object `next()` resolves with; it sends
 *   `{ result, error, context }` with `toCrossJSONStream`, and its client reads
 *   each record as it arrives with `fromCrossJSON` and one `refs` map.
 * - A failing source fails a little later (a timer), after the boundary ran,
 *   as a database call would.
 */
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONAsync, toCrossJSONStream } from "seroval";
import { appErrorAdapter, serverFnErrors } from "./server-fn-errors";

export const DATABASE_PASSWORD = "s3cr3t-pass-123";
export const LEAK = `Failed query: params: ${DATABASE_PASSWORD}`;
export const CF_RAY = "8f1c2a3b4d5e6f70-WAW";

type ServerOptions = Parameters<NonNullable<typeof serverFnErrors.options.server>>[0];

/** What the boundary resolves with: Start's context object, the handler's value as its `result`. */
export interface Returned {
	result: unknown;
	error?: unknown;
}

/**
 * Runs `serverFnErrors` as Start does for the server function `name`, its
 * `next()` resolving with `given`, and resolves with what the boundary returns.
 */
export async function runBoundary(given: Returned, name = "listClients"): Promise<Returned> {
	const server = serverFnErrors.options.server;
	if (!server) throw new TypeError("serverFnErrors has no server function");
	const options = {
		data: undefined,
		context: {},
		next: async () => given,
		method: "GET",
		serverFnMeta: { id: "fn-id", name, filename: "src/core/fn.ts" },
		signal: new AbortController().signal,
	};
	return (await server(options as unknown as ServerOptions)) as unknown as Returned;
}

/** The plugins Start sends a server function's answer with: the app's adapters ahead of the router's. */
export const PLUGINS = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];

/**
 * What Start sends for a call that rejected with `error` (`toCrossJSONAsync`
 * of it, in its handler's `catch`), and what its client reads back.
 */
export async function sentFor(error: unknown): Promise<{ wire: string; client: unknown }> {
	const wire = JSON.stringify(await toCrossJSONAsync(error, { refs: new Map(), plugins: PLUGINS }));
	return { wire, client: fromCrossJSON(JSON.parse(wire), { refs: new Map(), plugins: PLUGINS }) };
}

/**
 * The error Start's handler rejects the call with when sending `returned`
 * fails while the result is first read (seroval's `onError`, which
 * `serializeResult` rethrows); fails the test when it is sent.
 */
export function serializationFailureOf(returned: Returned): unknown {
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

/** `target` with an enumerable getter at `key` that throws `failure`. */
export function withGetter<T extends object>(target: T, key: PropertyKey, failure: unknown): T {
	return Object.defineProperty(target, key, {
		get: () => {
			throw failure;
		},
		enumerable: true,
		configurable: true,
	});
}

/** What the boundary returns for the server function `name` whose handler returned `value`. */
export function callServerFn(value: unknown, name?: string): Promise<Returned> {
	return runBoundary({ context: {}, sendContext: {}, result: value } as Returned, name);
}

/**
 * Sends what the boundary returned as Start's server-function handler does
 * (`toCrossJSONStream` of `{ result, error, context }`, the app's adapters
 * ahead of the router's plugins) and reads it back as Start's client does,
 * each record as it is sent, with one `refs` map. `client` is the `result` the
 * client reads; `wire` resolves with every record sent, once every promise,
 * iterable and stream in it has settled.
 */
export function overTheWire(returned: Returned): { client: unknown; wire: Promise<string> } {
	const records: string[] = [];
	const options = { refs: new Map(), plugins: PLUGINS };
	let root: { result: unknown } | undefined;
	const wire = new Promise<string>((resolve, reject) => {
		toCrossJSONStream(
			{ result: returned.result, error: returned.error, context: {} },
			{
				refs: new Map(),
				plugins: PLUGINS,
				onParse: (node) => {
					const record = JSON.stringify(node);
					records.push(record);
					const read = fromCrossJSON(JSON.parse(record), options) as { result: unknown };
					root ??= read;
				},
				onDone: () => resolve(records.join("\n")),
				onError: reject,
			},
		);
	});
	if (root === undefined) throw new TypeError("nothing was sent at once");
	return { client: root.result, wire };
}

/** A promise that rejects with `failure` on the next timer tick. */
export function rejectSoon(failure: unknown): Promise<never> {
	return new Promise((_resolve, reject) => {
		setTimeout(() => reject(failure), 1);
	});
}

/** The value `promise` rejects with; fails the test when it resolves. */
export async function failureOf(promise: unknown): Promise<unknown> {
	try {
		await promise;
	} catch (failure) {
		return failure;
	}
	expect.fail("the promise resolved; expected it to reject");
}

/** What a reader gets from a failing value: what was delivered before the failure, then the failure. */
interface Read {
	before: unknown[];
	failure: unknown;
}

export const viaPromise = async (promise: unknown): Promise<Read> => ({
	before: [],
	failure: await failureOf(promise),
});

export async function viaIterable(iterable: unknown): Promise<Read> {
	const before: unknown[] = [];
	try {
		for await (const item of iterable as AsyncIterable<unknown>) before.push(item);
	} catch (failure) {
		return { before, failure };
	}
	expect.fail("the iterable finished; expected it to throw");
}

export function viaSyncIterable(iterable: unknown): Read {
	const before: unknown[] = [];
	try {
		for (const item of iterable as Iterable<unknown>) before.push(item);
	} catch (failure) {
		return { before, failure };
	}
	expect.fail("the iterable finished; expected it to throw");
}

export async function viaStream(stream: unknown): Promise<Read> {
	const reader = (stream as ReadableStream<unknown>).getReader();
	const before: unknown[] = [];
	try {
		for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
			before.push(chunk.value);
		}
	} catch (failure) {
		return { before, failure };
	}
	expect.fail("the stream closed; expected it to error");
}

/** The value of an async iterable's first step: its first item, or what it returns when it has none. */
async function firstStep(iterable: unknown): Promise<Bag> {
	const step = await (iterable as AsyncIterable<unknown>)[Symbol.asyncIterator]().next();
	return step.value as Bag;
}

/** What the source delivers before it fails, in each form that can deliver some. */
const FIRST = { n: 1, label: "first" };

/** A shape a server function's result can hold a failing source in. */
interface Form {
	/** The handler's value, holding one source that delivers `FIRST` or nothing, then fails with `failure`. */
	result: (failure: unknown) => unknown;
	/** What a reader gets from that value, the boundary's or the client's copy of it. */
	read: (value: unknown) => Promise<Read>;
	/** What the reader gets before the failure. */
	before: unknown[];
}

export type Bag = Record<string, unknown>;

export const FORMS: [string, Form][] = [
	[
		"a promise in an object: { later }",
		{
			result: (failure) => ({ later: rejectSoon(failure) }),
			read: (value) => viaPromise((value as Bag).later),
			before: [],
		},
	],
	[
		"a promise as the whole result",
		{ result: (failure) => rejectSoon(failure), read: (value) => viaPromise(value), before: [] },
	],
	[
		'a promise in a Set, in a Map, in an array, in an object: { a: [new Map([["k", new Set([later])]])] }',
		{
			result: (failure) => ({ a: [new Map([["k", new Set([rejectSoon(failure)])]])] }),
			read: (value) => {
				const [map] = (value as { a: Map<string, Set<unknown>>[] }).a;
				const [later] = map?.get("k") ?? [];
				return viaPromise(later);
			},
			before: [],
		},
	],
	[
		"a promise in a null-prototype object",
		{
			result: (failure) => Object.assign(Object.create(null), { later: rejectSoon(failure) }),
			read: (value) => viaPromise((value as Bag).later),
			before: [],
		},
	],
	[
		"a promise that resolves to a value holding a rejected promise: { outer }",
		{
			result: (failure) => ({ outer: (async () => ({ inner: rejectSoon(failure) }))() }),
			read: async (value) => {
				const outer = (await (value as Bag).outer) as Bag;
				return viaPromise(outer.inner);
			},
			before: [],
		},
	],
	[
		"an async iterable that yields once, then throws: { items }",
		{
			result: (failure) => ({
				items: (async function* () {
					yield FIRST;
					await new Promise((resolve) => setTimeout(resolve, 1));
					throw failure;
				})(),
			}),
			read: (value) => viaIterable((value as Bag).items),
			before: [FIRST],
		},
	],
	[
		"a promise in a property of an async iterable: { items } holding { total: later }",
		{
			result: (failure) => ({
				items: Object.assign((async function* () {})(), { total: rejectSoon(failure) }),
			}),
			read: (value) => viaPromise(((value as Bag).items as Bag).total),
			before: [],
		},
	],
	[
		"a ReadableStream that enqueues once, then errors: { stream }",
		{
			result: (failure) => {
				let pulls = 0;
				return {
					stream: new ReadableStream({
						async pull(controller) {
							pulls++;
							if (pulls === 1) return controller.enqueue(FIRST);
							await new Promise((resolve) => setTimeout(resolve, 1));
							controller.error(failure);
						},
					}),
				};
			},
			read: (value) => viaStream((value as Bag).stream),
			before: [FIRST],
		},
	],
	[
		"an async iterable's item holding a rejected promise: { items } yielding { inner: later }",
		{
			result: (failure) => ({
				items: (async function* () {
					yield { inner: rejectSoon(failure) };
				})(),
			}),
			read: async (value) => viaPromise((await firstStep((value as Bag).items)).inner),
			before: [],
		},
	],
	[
		"an async iterable's return value holding a rejected promise: { items } returning { inner: later }",
		{
			result: (failure) => ({
				items: {
					[Symbol.asyncIterator]: () => ({
						next: async () => ({ done: true, value: { inner: rejectSoon(failure) } }),
					}),
				},
			}),
			read: async (value) => viaPromise((await firstStep((value as Bag).items)).inner),
			before: [],
		},
	],
	[
		"a stream chunk holding a rejected promise: { stream } enqueueing { inner: later }",
		{
			result: (failure) => ({
				stream: new ReadableStream({
					start(controller) {
						controller.enqueue({ inner: rejectSoon(failure) });
						controller.close();
					},
				}),
			}),
			read: async (value) => {
				const chunk = await ((value as Bag).stream as ReadableStream<Bag>).getReader().read();
				return viaPromise(chunk.value?.inner);
			},
			before: [],
		},
	],
];

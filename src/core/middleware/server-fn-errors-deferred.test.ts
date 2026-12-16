import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONStream } from "seroval";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import { appErrorAdapter, serverFnErrors } from "./server-fn-errors";

// A server function's result can deliver a failure after the handler returned:
// a promise rejects, an async iterable throws, a ReadableStream errors (#52).
// Assumptions these tests encode:
// - Start awaits the handler, then hands the boundary its value as the
//   `result` of the context object `next()` resolves with; it sends
//   `{ result, error, context }` with `toCrossJSONStream`, and its client reads
//   each record in order with `fromCrossJSON` and one `refs` map.
// - A failing source fails a little later (a timer), after the boundary ran,
//   as a database call would.
// Not tested here: what the boundary does with a thrown value, which
// `server-fn-errors.test.ts` covers and this file must not change.

const DATABASE_PASSWORD = "s3cr3t-pass-123";
const LEAK = `Failed query: params: ${DATABASE_PASSWORD}`;
const CF_RAY = "8f1c2a3b4d5e6f70-WAW";

/** The request Start is serving; `getRequest()` returns it, as Start's request context would. */
const serving = vi.hoisted(() => ({ request: new Request("https://app.test/") }));

// Server-only modules the middleware reads; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PASSWORD: "s3cr3t-pass-123" } }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => serving.request }));

/** Starts a new request to a server function, with `cfRay` as its `cf-ray` header. */
function startRequest(cfRay: string): void {
	serving.request = new Request("https://app.test/_serverFn/fn-id", {
		headers: { "cf-ray": cfRay },
	});
}

type ServerOptions = Parameters<NonNullable<typeof serverFnErrors.options.server>>[0];

/** What the boundary resolves with: Start's context object, the handler's value as its `result`. */
interface Returned {
	result: unknown;
	error?: unknown;
}

/**
 * Runs `serverFnErrors` as Start does for the server function `name` whose
 * handler returned `value`, and resolves with what the boundary returns.
 */
async function callServerFn(value: unknown, name = "listClients"): Promise<Returned> {
	const server = serverFnErrors.options.server;
	if (!server) throw new TypeError("serverFnErrors has no server function");
	const options = {
		data: undefined,
		context: {},
		next: async () => ({ context: {}, sendContext: {}, result: value }),
		method: "GET",
		serverFnMeta: { id: "fn-id", name, filename: "src/core/fn.ts" },
		signal: new AbortController().signal,
	};
	return (await server(options as unknown as ServerOptions)) as unknown as Returned;
}

/**
 * Sends what the boundary returned as Start's server-function handler does
 * (`toCrossJSONStream` of `{ result, error, context }`, the app's adapters
 * ahead of the router's plugins) and reads it back as Start's client does,
 * each record as it is sent, with one `refs` map. `client` is the `result` the
 * client reads; `wire` resolves with every record sent, once every promise,
 * iterable and stream in it has settled.
 */
function overTheWire(returned: Returned): { client: unknown; wire: Promise<string> } {
	const plugins = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];
	const records: string[] = [];
	const options = { refs: new Map(), plugins };
	let root: { result: unknown } | undefined;
	const wire = new Promise<string>((resolve, reject) => {
		toCrossJSONStream(
			{ result: returned.result, error: returned.error, context: {} },
			{
				refs: new Map(),
				plugins,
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
function rejectSoon(failure: unknown): Promise<never> {
	return new Promise((_resolve, reject) => {
		setTimeout(() => reject(failure), 1);
	});
}

/** The value `promise` rejects with; fails the test when it resolves. */
async function failureOf(promise: unknown): Promise<unknown> {
	try {
		await promise;
	} catch (failure) {
		return failure;
	}
	expect.fail("the promise resolved; expected it to reject");
}

/** What a client reads from a failing value: what was delivered before the failure, then the failure. */
interface Read {
	before: unknown[];
	failure: unknown;
}

const viaPromise = async (promise: unknown): Promise<Read> => ({
	before: [],
	failure: await failureOf(promise),
});

async function viaIterable(iterable: unknown): Promise<Read> {
	const before: unknown[] = [];
	try {
		for await (const item of iterable as AsyncIterable<unknown>) before.push(item);
	} catch (failure) {
		return { before, failure };
	}
	expect.fail("the iterable finished; expected it to throw");
}

async function viaStream(stream: unknown): Promise<Read> {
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

/** What the source delivers before it fails, in each form that can deliver some. */
const FIRST = { n: 1, label: "first" };

/** A shape a server function's result can hold a failing source in. */
interface Form {
	/** The handler's value, holding one source that delivers `FIRST` or nothing, then fails with `failure`. */
	result: (failure: unknown) => unknown;
	/** What the client reads from its copy of that value. */
	read: (client: unknown) => Promise<Read>;
	/** What the client reads before the failure. */
	before: unknown[];
}

type Bag = Record<string, unknown>;

const FORMS: [string, Form][] = [
	[
		"a promise in an object: { later }",
		{
			result: (failure) => ({ later: rejectSoon(failure) }),
			read: (client) => viaPromise((client as Bag).later),
			before: [],
		},
	],
	[
		"a promise as the whole result",
		{ result: (failure) => rejectSoon(failure), read: (client) => viaPromise(client), before: [] },
	],
	[
		'a promise in a Set, in a Map, in an array, in an object: { a: [new Map([["k", new Set([later])]])] }',
		{
			result: (failure) => ({ a: [new Map([["k", new Set([rejectSoon(failure)])]])] }),
			read: (client) => {
				const [map] = (client as { a: Map<string, Set<unknown>>[] }).a;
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
			read: (client) => viaPromise((client as Bag).later),
			before: [],
		},
	],
	[
		"a promise that resolves to a value holding a rejected promise: { outer }",
		{
			result: (failure) => ({ outer: (async () => ({ inner: rejectSoon(failure) }))() }),
			read: async (client) => {
				const outer = (await (client as Bag).outer) as Bag;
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
			read: (client) => viaIterable((client as Bag).items),
			before: [FIRST],
		},
	],
	[
		"a promise in a property of an async iterable: { items } holding { total: later }",
		{
			result: (failure) => ({
				items: Object.assign((async function* () {})(), { total: rejectSoon(failure) }),
			}),
			read: (client) => viaPromise(((client as Bag).items as Bag).total),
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
			read: (client) => viaStream((client as Bag).stream),
			before: [FIRST],
		},
	],
];

/** Each value a source can fail with: an `Error`, then what is not one. */
const FAILURES: [string, unknown][] = [
	["an Error", new Error(LEAK)],
	["a string", LEAK],
	["a plain object", { message: LEAK }],
	["null", null],
	["undefined", undefined],
];

const ROWS = FORMS.flatMap(([form, shape]) =>
	FAILURES.map(([label, failure]) => [form, label, shape, failure] as const),
);

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
	startRequest(CF_RAY);
	errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	errorSpy.mockRestore();
});

/** The one record `console.error` was called with. */
function loggedRecord(): Record<string, unknown> {
	expect(errorSpy).toHaveBeenCalledTimes(1);
	const [raw] = errorSpy.mock.calls[0] ?? [];
	return JSON.parse(raw as string) as Record<string, unknown>;
}

describe("serverFnErrors on a failure the result delivers after the handler returned", () => {
	it.each(ROWS)(
		"%s, failing with %s: the client reads the 500 INTERNAL AppError, never the message, and one record is logged",
		async (_form, _label, { result, read, before }, failure) => {
			const { client, wire } = overTheWire(await callServerFn(result(failure)));
			const got = await read(client);
			const sent = await wire;

			expect(sent).not.toContain("Failed query");
			expect(sent).not.toContain(DATABASE_PASSWORD);
			expect(got.before).toEqual(before);
			expect(got.failure).toBeInstanceOf(AppError);
			expect(got.failure).toMatchObject({
				message: "Internal server error",
				code: "INTERNAL",
				status: 500,
				requestId: CF_RAY,
			});
			const record = loggedRecord();
			expect(record).toMatchObject({
				message: "unhandled_error",
				requestId: CF_RAY,
				method: "GET",
				route: "serverFn:listClients",
			});
			expect(JSON.stringify(record)).not.toContain(DATABASE_PASSWORD);
		},
	);
});

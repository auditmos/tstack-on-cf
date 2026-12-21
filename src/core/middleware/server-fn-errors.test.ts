import { createRequire } from "node:module";
import { notFound, redirect } from "@tanstack/react-router";
import type { AnySerializationAdapter } from "@tanstack/react-router/ssr/client";
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import { appErrorAdapter, serverFnErrors } from "./server-fn-errors";

const DATABASE_PASSWORD = "s3cr3t-pass-123";
const CF_RAY = "8f1c2a3b4d5e6f70-WAW";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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

type ServerOptions = Parameters<NonNullable<typeof serverFnErrors.options.server>>[0];

/**
 * Runs `serverFnErrors` as Start does for the server function `name` (no
 * `serverFnMeta` at all when `null`), with `next` standing for the rest of the chain.
 */
function runBoundary(
	next: () => Promise<unknown>,
	name: string | null = "listClients",
): Promise<unknown> {
	const server = serverFnErrors.options.server;
	if (!server) throw new TypeError("serverFnErrors has no server function");
	const options = {
		data: undefined,
		context: {},
		next,
		method: "GET",
		serverFnMeta: name === null ? undefined : { id: "fn-id", name, filename: "src/core/fn.ts" },
		signal: new AbortController().signal,
	};
	return Promise.resolve(server(options as unknown as ServerOptions));
}

/** The value `runBoundary` rejects with; fails the test when it resolves. */
async function thrownBy(next: () => Promise<unknown>, name?: string | null): Promise<unknown> {
	try {
		await runBoundary(next, name);
	} catch (error) {
		return error;
	}
	expect.fail("serverFnErrors resolved; expected it to throw");
}

/**
 * `next` as Start's chain answers when the rest of it throws `value`: it
 * rejects with it, a falsy one and `undefined` included.
 */
function chainThrowing(value: unknown): () => Promise<unknown> {
	return async () => {
		throw value;
	};
}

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

describe("serverFnErrors", () => {
	it("returns what the rest of the chain returns when nothing throws", async () => {
		const result = { result: ["a client"], context: {} };
		await expect(runBoundary(async () => result)).resolves.toBe(result);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("rethrows an AppError unchanged but for requestId, the request's cf-ray, and logs nothing", async () => {
		const appError = new AppError("Email already exists", "CONFLICT", 409, "email");
		const thrown = await thrownBy(chainThrowing(appError));
		expect(thrown).toBe(appError);
		expect(thrown).toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
			requestId: CF_RAY,
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("replaces anything else with a 500 INTERNAL AppError and logs it once, redacted", async () => {
		const dbError = new Error(`Failed query: select … params: ${DATABASE_PASSWORD}`);
		const thrown = await thrownBy(chainThrowing(dbError));

		expect(thrown).toBeInstanceOf(AppError);
		expect(thrown).toMatchObject({
			message: "Internal server error",
			code: "INTERNAL",
			status: 500,
			requestId: CF_RAY,
		});
		const appError = thrown as AppError;
		expect(appError.field).toBeUndefined();
		expect(appError.cause).toBeUndefined();
		const own = JSON.stringify({ ...appError, message: appError.message, stack: appError.stack });
		expect(own).not.toContain("Failed query");
		expect(own).not.toContain(DATABASE_PASSWORD);

		const record = loggedRecord();
		expect(record).toMatchObject({
			message: "unhandled_error",
			requestId: CF_RAY,
			method: "GET",
			route: "serverFn:listClients",
			error: { name: "Error", message: "Failed query: select … params: [redacted]" },
		});
		expect(JSON.stringify(record)).not.toContain(DATABASE_PASSWORD);
	});

	it("logs a failed query's cause, the database's reason and SQLSTATE, redacted", async () => {
		const cause = Object.assign(new Error(`password ${DATABASE_PASSWORD} rejected`), {
			name: "NeonDbError",
			code: "28P01",
		});
		await thrownBy(chainThrowing(new DrizzleQueryError("select 1", [], cause)));

		expect(loggedRecord().error).toMatchObject({
			name: "DrizzleQueryError",
			cause: { name: "NeonDbError", message: "password [redacted] rejected", code: "28P01" },
		});
	});

	it("sends the client neither the SQL nor the password", async () => {
		const thrown = await thrownBy(
			chainThrowing(new Error(`Failed query: params: ${DATABASE_PASSWORD}`)),
		);
		const plugins = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];
		const wire = JSON.stringify(await toCrossJSONAsync(thrown, { refs: new Map(), plugins }));
		expect(wire).toContain("Internal server error");
		expect(wire).not.toContain("Failed query");
		expect(wire).not.toContain(DATABASE_PASSWORD);
	});

	it("names the route after the server function, serverFn:unknown when Start gives no name", async () => {
		await thrownBy(chainThrowing(new Error("boom")), "examplefunction");
		expect(loggedRecord().route).toBe("serverFn:examplefunction");
		errorSpy.mockClear();

		await expect(runBoundary(chainThrowing(new Error("boom")), null)).rejects.toBeInstanceOf(
			AppError,
		);
		expect(loggedRecord().route).toBe("serverFn:unknown");
	});

	/**
	 * `next` for a server function that calls `depth` others in turn, in the
	 * same request: each inner one has its own boundary, and its error reaches
	 * the caller's chain as a rejection, as Start's fetcher throws `result.error`.
	 */
	function calling(depth: number, innermost: () => Promise<unknown>): () => Promise<unknown> {
		let call = innermost;
		for (let level = depth; level > 0; level--) {
			const inner = call;
			call = () => runBoundary(inner, `inner${level}`);
		}
		return call;
	}

	/** The id any other boundary gives in the current request. */
	async function idOfThisRequest(): Promise<string | undefined> {
		errorSpy.mockClear();
		const probe = (await thrownBy(chainThrowing(new Error("probe")))) as AppError;
		return probe.requestId;
	}

	// One id per request, the same in the record and on the client's error, at
	// any depth of server functions calling each other (#47, finding 3).
	it.each([
		["directly", 0, CF_RAY],
		["directly", 0, null],
		["through one outer server function", 1, CF_RAY],
		["through one outer server function", 1, null],
		["through two outer server functions", 2, CF_RAY],
		["through two outer server functions", 2, null],
	])(
		"an Error thrown %s (depth %i), cf-ray %s: one record, under the client's id",
		async (_how, depth, cfRay) => {
			startRequest(cfRay);
			const thrown = (await thrownBy(calling(depth, chainThrowing(new Error("boom"))))) as AppError;

			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown.code).toBe("INTERNAL");
			const record = loggedRecord();
			expect(record.route).toBe(depth === 0 ? "serverFn:listClients" : `serverFn:inner${depth}`);
			expect(record.requestId).toBe(thrown.requestId);
			if (cfRay === null) expect(thrown.requestId).toMatch(UUID);
			else expect(thrown.requestId).toBe(cfRay);
			expect(await idOfThisRequest()).toBe(thrown.requestId);
		},
	);

	it.each([
		["directly", 0, CF_RAY],
		["directly", 0, null],
		["through one outer server function", 1, CF_RAY],
		["through one outer server function", 1, null],
	])(
		"an AppError thrown %s (depth %i), cf-ray %s: the request's id, no record",
		async (_how, depth, cfRay) => {
			startRequest(cfRay);
			const appError = new AppError("Not found", "NOT_FOUND", 404);
			const thrown = await thrownBy(calling(depth, chainThrowing(appError)));

			expect(thrown).toBe(appError);
			expect(errorSpy).not.toHaveBeenCalled();
			if (cfRay === null) expect(appError.requestId).toMatch(UUID);
			else expect(appError.requestId).toBe(cfRay);
			expect(await idOfThisRequest()).toBe(appError.requestId);
		},
	);

	it.each([
		["with", ["ray-1", "ray-2", "ray-3"]],
		["without", [null, null, null]],
	])(
		"one shared AppError thrown in three requests %s cf-ray gets each request's own id",
		async (_how, rays) => {
			const shared = new AppError("Not found", "NOT_FOUND", 404);
			const ids: (string | undefined)[] = [];
			for (const cfRay of rays) {
				startRequest(cfRay);
				errorSpy.mockClear();
				await thrownBy(chainThrowing(shared));
				expect(errorSpy).not.toHaveBeenCalled();
				ids.push(shared.requestId);
				expect(shared.requestId).toBe(cfRay ?? (await idOfThisRequest()));
			}
			expect(new Set(ids).size).toBe(3);
		},
	);

	// Every value JavaScript can throw that is not an AppError, nor Start's
	// redirect, notFound or Response.
	it.each([
		["an Error", new Error("boom"), "Error", "boom"],
		["a TypeError", new TypeError("boom"), "TypeError", "boom"],
		["the string 'boom'", "boom", "NonError", "boom"],
		["an object", { sql: "select secret" }, "NonError", "[object Object]"],
		["a number", 42, "NonError", "42"],
		["null", null, "NonError", "null"],
		["an empty string", "", "NonError", ""],
		["0", 0, "NonError", "0"],
		["-0", -0, "NonError", "0"],
		["0n", 0n, "NonError", "0"],
		["false", false, "NonError", "false"],
		["NaN", Number.NaN, "NonError", "NaN"],
		["undefined", undefined, "NonError", "undefined"],
	])(
		"logs %s once and replaces it with a 500 INTERNAL AppError",
		async (_label, value, name, message) => {
			const thrown = await thrownBy(chainThrowing(value));
			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown).toMatchObject({
				message: "Internal server error",
				code: "INTERNAL",
				status: 500,
				requestId: CF_RAY,
			});
			expect(JSON.stringify({ ...(thrown as AppError) })).not.toContain("select secret");
			expect(loggedRecord()).toMatchObject({
				requestId: CF_RAY,
				route: "serverFn:listClients",
				error: { name, message },
			});
		},
	);

	// Start before 1.169 resolved with a falsy thrown value as the chain's `error`.
	it.each([null, "", 0, false, Number.NaN])(
		"handles %j in the result's error like a throw",
		async (value) => {
			const thrown = await thrownBy(async () => ({ context: {}, error: value }));
			expect(thrown).toMatchObject({ code: "INTERNAL", status: 500, requestId: CF_RAY });
			expect(loggedRecord()).toMatchObject({ error: { name: "NonError", message: String(value) } });
		},
	);

	it("returns a result whose error is undefined: nothing was thrown", async () => {
		const result = { context: {}, result: undefined, error: undefined };
		await expect(runBoundary(async () => result)).resolves.toBe(result);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it.each([
		["a redirect", () => redirect({ to: "/" })],
		["a notFound", () => notFound()],
		["a Response", () => new Response(null, { status: 204 })],
	])("passes %s through unchanged and logs nothing", async (_label, make) => {
		const value = make();
		const thrown = await thrownBy(chainThrowing(value));
		expect(thrown).toBe(value);
		expect(thrown).not.toHaveProperty("requestId");
		expect(errorSpy).not.toHaveBeenCalled();
	});

	// The owner's decision of 2026-12-17 (#44, point 6): only a 400–599 status is an answer.
	it.each([600, 200, 302, 399, Number.NaN, 503.5])(
		"logs an AppError with status %s once and replaces it with the 500 INTERNAL",
		async (status) => {
			const wiring = new AppError("deliberate", "INTERNAL", status);
			const thrown = await thrownBy(chainThrowing(wiring));

			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown).not.toBe(wiring);
			expect(thrown).toMatchObject({
				message: "Internal server error",
				code: "INTERNAL",
				status: 500,
				requestId: CF_RAY,
			});
			expect(loggedRecord()).toEqual({
				message: "unhandled_error",
				requestId: CF_RAY,
				method: "GET",
				route: "serverFn:listClients",
				error: { name: "AppError", message: "deliberate", stack: expect.any(String) },
			});
		},
	);

	it.each([400, 499, 500, 503, 599])(
		"lets an AppError with status %i through, not logged",
		async (status) => {
			const answer = new AppError("deliberate", "INTERNAL", status);

			expect(await thrownBy(chainThrowing(answer))).toBe(answer);
			expect(answer.requestId).toBe(CF_RAY);
			expect(errorSpy).not.toHaveBeenCalled();
		},
	);
});

/**
 * Serializes `value` the way Start's server-function handler sends an error
 * (`toCrossJSONAsync` with a fresh `refs` map) and reads it back the way its
 * client fetcher does (`fromCrossJSON`), with Start's plugin order: the app's
 * adapters first, then the router's defaults, `ShallowErrorPlugin` among them.
 */
async function roundTrip(value: unknown, adapters: AnySerializationAdapter[]): Promise<unknown> {
	const plugins = [...adapters.map(makeSerovalPlugin), ...createDefaultSerovalPlugins()];
	const wire = JSON.stringify(await toCrossJSONAsync(value, { refs: new Map(), plugins }));
	return fromCrossJSON(JSON.parse(wire), { refs: new Map(), plugins });
}

function conflict(): AppError {
	const error = new AppError("Email already exists", "CONFLICT", 409, "email");
	error.requestId = "req-1";
	return error;
}

describe("appErrorAdapter through Start's serializer", () => {
	it("brings an AppError back as an AppError with message, code, status, field and requestId", async () => {
		const back = await roundTrip(conflict(), [appErrorAdapter]);
		expect(back).toBeInstanceOf(AppError);
		expect(back).toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
			requestId: "req-1",
		});
	});

	it("keeps field and requestId absent when the AppError has neither", async () => {
		const back = await roundTrip(new AppError("Internal server error", "INTERNAL"), [
			appErrorAdapter,
		]);
		expect(back).toBeInstanceOf(AppError);
		expect(back).toMatchObject({ message: "Internal server error", code: "INTERNAL", status: 500 });
		expect((back as AppError).field).toBeUndefined();
		expect((back as AppError).requestId).toBeUndefined();
	});

	it("does not send the server's stack", async () => {
		const plugins = [makeSerovalPlugin(appErrorAdapter), ...createDefaultSerovalPlugins()];
		const wire = JSON.stringify(await toCrossJSONAsync(conflict(), { refs: new Map(), plugins }));
		expect(wire).not.toContain("server-fn-errors.test");
		expect(wire).not.toContain("stack");
	});

	it("is what keeps the fields: without it the client gets a plain Error with the message only", async () => {
		const back = await roundTrip(conflict(), []);
		expect(back).toBeInstanceOf(Error);
		expect(back).not.toBeInstanceOf(AppError);
		expect(Object.keys(back as Error)).toEqual([]);
		expect((back as Error).message).toBe("Email already exists");
		expect(back).not.toHaveProperty("code");
		expect(back).not.toHaveProperty("status");
		expect(back).not.toHaveProperty("field");
		expect(back).not.toHaveProperty("requestId");
	});

	it("runs on the seroval Start itself uses, declared in router-core's own range", () => {
		const fromRouter = createRequire(require.resolve("@tanstack/react-router/package.json"));
		const routerCorePkg = fromRouter.resolve("@tanstack/router-core/package.json");
		const routerCore = createRequire(routerCorePkg)(routerCorePkg) as {
			dependencies: Record<string, string>;
		};
		const startSeroval = createRequire(routerCorePkg)("seroval/package.json") as {
			version: string;
		};
		const ownSeroval = createRequire(__filename)("seroval/package.json") as { version: string };
		const manifest = createRequire(__filename)("../../../package.json") as {
			devDependencies: Record<string, string>;
		};

		expect(ownSeroval.version).toBe(startSeroval.version);
		expect(manifest.devDependencies.seroval).toBe(routerCore.dependencies.seroval);
	});
});

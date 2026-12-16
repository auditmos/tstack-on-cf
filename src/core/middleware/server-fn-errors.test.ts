import { createRequire } from "node:module";
import { notFound, redirect } from "@tanstack/react-router";
import type { AnySerializationAdapter } from "@tanstack/react-router/ssr/client";
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { type MockInstance, vi } from "vitest";
import { AppError } from "@/core/errors";
import { appErrorAdapter, serverFnErrors } from "./server-fn-errors";

const DATABASE_PASSWORD = "s3cr3t-pass-123";
const CF_RAY = "8f1c2a3b4d5e6f70-WAW";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const headers = vi.hoisted(() => ({ values: {} as Record<string, string> }));

// Server-only modules the middleware reads; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PASSWORD: "s3cr3t-pass-123" } }));
vi.mock("@tanstack/react-start/server", () => ({
	getRequestHeader: (name: string) => headers.values[name.toLowerCase()],
}));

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
 * `next` as Start's chain answers when the rest of it throws `value`: its
 * `userNext` rethrows a truthy error, but resolves with `{ error: value }` for
 * a falsy one (`null`, `""`, `0`, `false`), which the boundary must still see.
 */
function chainThrowing(value: unknown): () => Promise<unknown> {
	return async () => {
		if (value) throw value;
		return { context: {}, error: value };
	};
}

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
	headers.values = { "cf-ray": CF_RAY };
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

	it("without a cf-ray header uses one UUID for the thrown error and the record", async () => {
		headers.values = {};
		const thrown = (await thrownBy(chainThrowing(new Error("boom")))) as AppError;
		expect(thrown.requestId).toMatch(UUID);
		expect(loggedRecord().requestId).toBe(thrown.requestId);
	});

	it("without a cf-ray header gives a passing AppError a UUID too", async () => {
		headers.values = {};
		const thrown = (await thrownBy(
			chainThrowing(new AppError("Not found", "NOT_FOUND", 404)),
		)) as AppError;
		expect(thrown.requestId).toMatch(UUID);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	// Every value JavaScript can throw that is not an AppError, nor Start's
	// redirect, notFound or Response: truthy ones reach the boundary as a
	// rejection, falsy ones as the chain's `error`. A thrown `undefined` cannot be
	// told from a function that returns nothing, so it is not in the table.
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

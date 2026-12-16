import type { AnySerializationAdapter } from "@tanstack/react-router/ssr/client";
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { vi } from "vitest";
import { AppError } from "@/core/errors";
import { appErrorAdapter } from "./server-fn-errors";

// Server-only modules the middleware reads; neither resolves in Node.
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: vi.fn() }));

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
});

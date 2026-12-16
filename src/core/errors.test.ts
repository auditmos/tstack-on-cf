import { expectTypeOf } from "vitest";
import {
	ApiError,
	AppError,
	type ErrorCode,
	isUniqueViolation,
	toApiError,
	unwrap,
} from "./errors";

/** The eight core codes of the cross-template error contract (#44). */
const CORE_CODES = [
	"VALIDATION",
	"BAD_REQUEST",
	"UNAUTHORIZED",
	"FORBIDDEN",
	"NOT_FOUND",
	"CONFLICT",
	"RATE_LIMITED",
	"INTERNAL",
] as const;

describe("ErrorCode", () => {
	// Checked by `pnpm types`; with the runtime table in `toApiError` below it
	// pins ERROR_CODES to exactly these eight.
	it("is exactly the contract's eight core codes", () => {
		expectTypeOf<ErrorCode>().toEqualTypeOf<(typeof CORE_CODES)[number]>();
	});
});

describe("AppError", () => {
	it("carries code, status, and optional field", () => {
		const err = new AppError("nope", "VALIDATION", 400, "email");
		expect(err).toBeInstanceOf(Error);
		expect(err.name).toBe("AppError");
		expect(err.message).toBe("nope");
		expect(err.code).toBe("VALIDATION");
		expect(err.status).toBe(400);
		expect(err.field).toBe("email");
	});

	it("defaults status to 500", () => {
		const err = new AppError("boom", "INTERNAL");
		expect(err.status).toBe(500);
		expect(err.field).toBeUndefined();
	});

	it("has no requestId until the server-function boundary sets one", () => {
		const err = new AppError("Email already exists", "CONFLICT", 409, "email");
		expect(err.requestId).toBeUndefined();
		err.requestId = "req-1";
		expect(err.requestId).toBe("req-1");
		expect(err.field).toBe("email");
	});
});

describe("isUniqueViolation", () => {
	it("detects pg code 23505 on error.cause", () => {
		const cause = Object.assign(new Error("duplicate key"), { code: "23505" });
		const err = new Error("Failed query");
		(err as Error & { cause: unknown }).cause = cause;
		expect(isUniqueViolation(err)).toBe(true);
	});

	it("returns false for other pg codes", () => {
		const cause = Object.assign(new Error("fk violation"), { code: "23503" });
		const err = new Error("Failed query");
		(err as Error & { cause: unknown }).cause = cause;
		expect(isUniqueViolation(err)).toBe(false);
	});

	it("returns false when cause is missing", () => {
		expect(isUniqueViolation(new Error("plain"))).toBe(false);
	});

	it("returns false for non-Error inputs", () => {
		expect(isUniqueViolation(null)).toBe(false);
		expect(isUniqueViolation("oops")).toBe(false);
		expect(isUniqueViolation({ code: "23505" })).toBe(false);
	});
});

describe("toApiError", () => {
	it("keeps the message, status, code, field, and request id the API's error handler sent", async () => {
		const res = Response.json(
			{ error: "Email already exists", code: "CONFLICT", field: "email", requestId: "req-409" },
			{ status: 409 },
		);

		const err = await toApiError(res, "Failed to create client");

		expect(err).toBeInstanceOf(ApiError);
		expect(err.name).toBe("ApiError");
		expect(err.message).toBe("Email already exists");
		expect(err.status).toBe(409);
		expect(err.code).toBe("CONFLICT");
		expect(err.field).toBe("email");
		expect(err.requestId).toBe("req-409");
	});

	// Every error body the API writes holds its request id, but a proxy that
	// replaces the body with text keeps the API's headers.
	it("takes the request id from the X-Request-Id header when the body is not JSON", async () => {
		const res = new Response("Bad Gateway", {
			status: 502,
			headers: { "X-Request-Id": "req-502" },
		});

		const err = await toApiError(res, "Failed to fetch client");

		expect(err.message).toBe("Failed to fetch client");
		expect(err.status).toBe(502);
		expect(err.requestId).toBe("req-502");
	});

	// A gateway or the platform can answer before the Worker does, with an HTML
	// page. Parsing that as JSON used to surface "Unexpected token '<'" in place
	// of the real status.
	it("falls back to the caller's message when the body is not JSON", async () => {
		const res = new Response("<html>502 Bad Gateway</html>", { status: 502 });

		const err = await toApiError(res, "Failed to delete client");

		expect(err.message).toBe("Failed to delete client");
		expect(err.status).toBe(502);
		expect(err.code).toBeUndefined();
		expect(err.field).toBeUndefined();
	});

	it("falls back to the caller's message when the body is empty", async () => {
		const err = await toApiError(new Response(null, { status: 500 }), "Failed to fetch clients");

		expect(err.message).toBe("Failed to fetch clients");
		expect(err.status).toBe(500);
	});

	it("keeps the RATE_LIMITED code of a 429", async () => {
		const res = Response.json({ error: "slow down", code: "RATE_LIMITED" }, { status: 429 });

		const err = await toApiError(res, "Failed");

		expect(err.status).toBe(429);
		expect(err.code).toBe("RATE_LIMITED");
	});

	it.each(CORE_CODES)("keeps the core code %s", async (code) => {
		const err = await toApiError(Response.json({ error: "e", code }, { status: 400 }), "Failed");

		expect(err.code).toBe(code);
	});

	it("drops a code the API never sends, and fields of the wrong type", async () => {
		const res = Response.json(
			{ error: "Teapot", code: "TEAPOT", field: 42, requestId: 7 },
			{ status: 418 },
		);

		const err = await toApiError(res, "Failed");

		expect(err.message).toBe("Teapot");
		expect(err.code).toBeUndefined();
		expect(err.field).toBeUndefined();
		expect(err.requestId).toBeUndefined();
	});
});

describe("unwrap", () => {
	it("returns the data of a successful result", () => {
		expect(unwrap({ ok: true, data: { id: 1 } })).toEqual({ id: 1 });
	});

	it("throws the very AppError a failed result carries", () => {
		const error = new AppError("Client not found", "NOT_FOUND", 404);

		let thrown: unknown;
		try {
			unwrap({ ok: false, error });
		} catch (caught) {
			thrown = caught;
		}

		expect(thrown).toBe(error);
	});
});

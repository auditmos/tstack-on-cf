import { vi } from "vitest";
import { SECRET_NAMES } from "@/core/unhandled-error";

/** What the database call rejects with; each test sets its own. */
const failure = vi.hoisted(() => ({ error: new Error("connect ENETUNREACH") as unknown }));

vi.mock("@/db/setup", () => ({
	getDb: () => ({
		execute: () => Promise.reject(failure.error),
	}),
}));

import { checkDatabase } from "./queries";

const ENV: Env = {
	CLOUDFLARE_ENV: "dev",
	DATABASE_HOST: "db.test.invalid/testdb?sslmode=require",
	DATABASE_USERNAME: "neondb_owner",
	DATABASE_PASSWORD: "npg_Secret123",
};

/** Runs the check against `error` and returns the one line it logged, parsed. */
async function loggedLine(error: unknown, env: Env = ENV): Promise<Record<string, unknown>> {
	failure.error = error;
	const spy = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await checkDatabase(env)).toBe("disconnected");
		expect(spy).toHaveBeenCalledTimes(1);
		const arg = spy.mock.calls[0]?.[0];
		expect(typeof arg).toBe("string");
		return JSON.parse(arg as string) as Record<string, unknown>;
	} finally {
		spy.mockRestore();
	}
}

describe("checkDatabase", () => {
	it("logs structured error JSON when the db call throws", async () => {
		const line = await loggedLine(new Error("connect ENETUNREACH"));

		expect(line).toEqual({ message: "db health check failed", error: "connect ENETUNREACH" });
	});

	it("redacts the password raw and encoded in one message", async () => {
		const env = { ...ENV, DATABASE_PASSWORD: "p/w#s3cr3t-123" };
		const line = await loggedLine(
			new Error("auth p/w#s3cr3t-123 failed for postgres://u:p%2Fw%23s3cr3t-123@db"),
			env,
		);

		expect(line.error).toBe("auth [redacted] failed for postgres://u:[redacted]@db");
	});

	// Every secret, raw and encoded, at the 8-character bound on the stored value,
	// thrown as an Error and as a bare value.
	const cases = SECRET_NAMES.flatMap((name) =>
		[
			{ name, value: "p/w#1234", redacted: true },
			{ name, value: "p/w#123", redacted: false },
		].flatMap((c) =>
			[
				{ ...c, form: "raw", text: c.value },
				{ ...c, form: "encoded", text: encodeURIComponent(c.value) },
			].flatMap((f) => [
				{ ...f, thrown: "an Error", make: (m: string): unknown => new Error(m) },
				{ ...f, thrown: "a string", make: (m: string): unknown => m },
			]),
		),
	);

	it.each(cases)(
		"$name $value, $form, in $thrown: redacted $redacted",
		async ({ name, value, text, redacted, make }) => {
			const line = await loggedLine(make(`failed with ${text}.`), { ...ENV, [name]: value });

			expect(line.error).toBe(`failed with ${redacted ? "[redacted]" : text}.`);
		},
	);
});

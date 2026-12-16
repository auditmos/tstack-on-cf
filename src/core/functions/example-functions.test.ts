import { expectTypeOf } from "vitest";
import { AppError } from "@/core/errors";
import { examplefunction } from "./example-functions";
import { validateExampleInput } from "./example-input";

/** What `validateExampleInput` throws for `input`; fails the test when it returns. */
function thrownBy(input: { exampleKey: string }): unknown {
	try {
		validateExampleInput(input);
	} catch (error) {
		return error;
	}
	expect.fail("validateExampleInput returned; expected it to throw");
}

describe("examplefunction's validator", () => {
	it("throws a 400 VALIDATION AppError naming exampleKey for an empty one", () => {
		const thrown = thrownBy({ exampleKey: "" });
		expect(thrown).toBeInstanceOf(AppError);
		expect(thrown).toMatchObject({ code: "VALIDATION", status: 400, field: "exampleKey" });
		// The first issue's own message, not Start's JSON dump of every issue.
		expect((thrown as AppError).message).not.toContain("[");
	});

	it("returns a valid input parsed by the schema", () => {
		expect(validateExampleInput({ exampleKey: "exampleValue" })).toEqual({
			exampleKey: "exampleValue",
		});
		const withExtra = { exampleKey: "exampleValue", extra: 1 } as { exampleKey: string };
		expect(validateExampleInput(withExtra)).toEqual({ exampleKey: "exampleValue" });
	});

	it("keeps the caller's type check on data, as the demo calls it", () => {
		expectTypeOf(examplefunction).toBeCallableWith({ data: { exampleKey: "exampleValue" } });
		// @ts-expect-error exampleKey must be a string
		expectTypeOf(examplefunction).toBeCallableWith({ data: { exampleKey: 1 } });
	});
});

import { z } from "zod";
import { parseRequest } from "@/hono/validation";

const ExampleInputSchema = z.object({ exampleKey: z.string().min(1) });

/**
 * `examplefunction`'s validator. A bad input throws a 400 `VALIDATION`
 * `AppError` naming its field, which the boundary passes to the client;
 * `.validator(ExampleInputSchema)` would throw a plain `Error` holding every
 * issue as JSON, logged and replaced by a 500. The parameter is the schema's
 * input, so callers' `data` stays type-checked.
 *
 * It lives apart from `example-functions.ts` on purpose: Start's compiler drops
 * what `.validator()` is given from the client bundle, but not an export of the
 * server-function file, which would ship Zod and `parseRequest` to the browser.
 */
export function validateExampleInput(input: z.input<typeof ExampleInputSchema>) {
	return parseRequest(ExampleInputSchema, input);
}

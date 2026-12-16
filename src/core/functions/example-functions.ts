import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { exampleMiddlewareWithContext } from "@/core/middleware/example-middleware";
import { parseRequest } from "@/hono/validation";

// import { env } from "cloudflare:workers";

const ExampleInputSchema = z.object({ exampleKey: z.string().min(1) });

/**
 * `examplefunction`'s validator. A bad input throws a 400 `VALIDATION`
 * `AppError` naming its field, which the boundary passes to the client;
 * `.validator(ExampleInputSchema)` would throw a plain `Error` holding every
 * issue as JSON, logged and replaced by a 500. The parameter is the schema's
 * input, so callers' `data` stays type-checked.
 */
export function validateExampleInput(input: z.input<typeof ExampleInputSchema>) {
	return parseRequest(ExampleInputSchema, input);
}

const baseFunction = createServerFn().middleware([exampleMiddlewareWithContext]);

export const examplefunction = baseFunction.validator(validateExampleInput).handler(async (ctx) => {
	// biome-ignore lint/suspicious/noConsole: structured demo log surfaces in Workers tail
	console.log(JSON.stringify({ message: "example-fn: executing" }));
	// biome-ignore lint/suspicious/noConsole: structured demo log surfaces in Workers tail
	console.log(JSON.stringify({ message: "example-fn: input", data: ctx.data }));
	// biome-ignore lint/suspicious/noConsole: structured demo log surfaces in Workers tail
	console.log(JSON.stringify({ message: "example-fn: middleware-context", context: ctx.context }));
	return "Function executed successfully";
});

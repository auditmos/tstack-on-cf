import { createServerFn } from "@tanstack/react-start";
import { getClients, type PaginationRequest, PaginationRequestSchema } from "@/db/client";
import { parseRequest } from "@/hono/validation";

/** A database error is logged and replaced by `serverFnErrors`, the boundary of every server function. */
export const listClients = createServerFn({ method: "GET" })
	.validator((input: Partial<PaginationRequest>) => parseRequest(PaginationRequestSchema, input))
	.handler(({ data }) => getClients(data));

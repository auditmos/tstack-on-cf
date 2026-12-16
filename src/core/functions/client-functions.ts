import { createServerFn } from "@tanstack/react-start";
import { getClients, PaginationRequestSchema } from "@/db/client";

/** A database error is logged and replaced by `serverFnErrors`, the boundary of every server function. */
export const listClients = createServerFn({ method: "GET" }).handler(() =>
	getClients(PaginationRequestSchema.parse({})),
);

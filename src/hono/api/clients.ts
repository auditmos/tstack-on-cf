import { unwrap } from "@/core/errors";
import {
	ClientCreateRequestSchema,
	ClientUpdateRequestSchema,
	IdParamSchema,
	PaginationRequestSchema,
} from "@/db/client";
import { createHono } from "@/hono/factory";
import * as clientService from "@/hono/services/client-service";
import { parseJsonBody, parseRequest } from "@/hono/validation";

const clientsEndpoint = createHono();

clientsEndpoint.get("/", async (c) => {
	const pagination = parseRequest(PaginationRequestSchema, {
		limit: c.req.query("limit"),
		offset: c.req.query("offset"),
	});
	return c.json(unwrap(await clientService.getClients(pagination)));
});

clientsEndpoint.get("/:id", async (c) => {
	const { id } = parseRequest(IdParamSchema, { id: c.req.param("id") });
	return c.json({ data: unwrap(await clientService.getClientById(id)) });
});

clientsEndpoint.post("/", async (c) => {
	const data = await parseJsonBody(ClientCreateRequestSchema, c.req);
	return c.json({ data: unwrap(await clientService.createClient(data)) }, 201);
});

clientsEndpoint.put("/:id", async (c) => {
	const { id } = parseRequest(IdParamSchema, { id: c.req.param("id") });
	const data = await parseJsonBody(ClientUpdateRequestSchema, c.req);
	return c.json({ data: unwrap(await clientService.updateClient(id, data)) });
});

clientsEndpoint.delete("/:id", async (c) => {
	const { id } = parseRequest(IdParamSchema, { id: c.req.param("id") });
	unwrap(await clientService.deleteClient(id));
	return c.body(null, 204);
});

export default clientsEndpoint;

export { createClient, deleteClient, getClient, getClients, updateClient } from "./queries";

export type {
	Client,
	ClientCreateInput,
	ClientListResponse,
	ClientUpdateInput,
	PaginationRequest,
} from "./schema";

export {
	ClientCreateRequestSchema,
	ClientUpdateRequestSchema,
	IdParamSchema,
	PaginationRequestSchema,
} from "./schema";

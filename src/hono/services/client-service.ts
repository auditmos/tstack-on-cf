import { AppError, isUniqueViolation, type Result } from "@/core/errors";
import type {
	Client,
	ClientCreateInput,
	ClientListResponse,
	ClientUpdateInput,
	PaginationRequest,
} from "@/db/client";
import * as clientQueries from "@/db/client";

function notFound(): Result<never> {
	return { ok: false, error: new AppError("Client not found", "NOT_FOUND", 404) };
}

function emailTaken(): Result<never> {
	return { ok: false, error: new AppError("Email already exists", "CONFLICT", 409, "email") };
}

export async function getClients(params: PaginationRequest): Promise<Result<ClientListResponse>> {
	return { ok: true, data: await clientQueries.getClients(params) };
}

export async function getClientById(id: string): Promise<Result<Client>> {
	const client = await clientQueries.getClient(id);
	return client ? { ok: true, data: client } : notFound();
}

export async function createClient(data: ClientCreateInput): Promise<Result<Client>> {
	try {
		return { ok: true, data: await clientQueries.createClient(data) };
	} catch (error) {
		if (isUniqueViolation(error)) return emailTaken();
		throw error;
	}
}

export async function updateClient(id: string, data: ClientUpdateInput): Promise<Result<Client>> {
	try {
		const client = await clientQueries.updateClient(id, data);
		return client ? { ok: true, data: client } : notFound();
	} catch (error) {
		if (isUniqueViolation(error)) return emailTaken();
		throw error;
	}
}

export async function deleteClient(id: string): Promise<Result<null>> {
	const deleted = await clientQueries.deleteClient(id);
	return deleted ? { ok: true, data: null } : notFound();
}

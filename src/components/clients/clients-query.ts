import { queryOptions } from "@tanstack/react-query";
import { listClients } from "@/core/functions/client-functions";

const PAGE_SIZE = 10;

/** Prefix of every page's key: invalidating it refreshes them all. */
export const CLIENTS_QUERY_KEY = ["clients"] as const;

export function clientsQueryOptions(page: number) {
	return queryOptions({
		queryKey: [...CLIENTS_QUERY_KEY, page],
		queryFn: ({ signal }) =>
			listClients({ data: { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, signal }),
		staleTime: 30_000,
	});
}

/**
 * The page in `/clients?page=2`. Anything else, a mistyped page included, shows
 * the first one. The key stays even without a page: the router lays this over
 * the raw search, so a missing key would let `?page=abc` through. Written without
 * Zod, which would reach the browser with the route.
 */
export function parseClientsSearch(search: Record<string, unknown>): { page?: number } {
	const page = Number(search.page);
	const isPage = Number.isInteger(page) && page > 1 && Number.isSafeInteger(page * PAGE_SIZE);
	return { page: isPage ? page : undefined };
}

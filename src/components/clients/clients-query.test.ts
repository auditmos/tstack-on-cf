import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { vi } from "vitest";
import { parseClientsSearch } from "./clients-query";

vi.mock("@/core/functions/client-functions", () => ({ listClients: vi.fn() }));

/** The match for `url`, whose search is the parsed one laid over the raw one. */
function matchOf(url: string) {
	const root = createRootRoute();
	const clients = createRoute({
		getParentRoute: () => root,
		path: "/clients",
		validateSearch: parseClientsSearch,
	});
	const router = createRouter({
		routeTree: root.addChildren([clients]),
		history: createMemoryHistory({ initialEntries: [url] }),
	});
	return router.matchRoutes(router.latestLocation).at(-1);
}

describe("the page in the /clients URL", () => {
	it.each([
		["/clients?page=3", 3],
		["/clients?page=%223%22", 3],
		["/clients", undefined],
		["/clients?page=1", undefined],
		["/clients?page=0", undefined],
		["/clients?page=-2", undefined],
		["/clients?page=1.5", undefined],
		["/clients?page=abc", undefined],
		["/clients?page=1e300", undefined],
		// A whole number, but the offset it asks for is not a safe one.
		["/clients?page=9007199254740991", undefined],
	])("reads %s as %s", (url, page) => {
		expect(matchOf(url)).toMatchObject({ routeId: "/clients", search: { page } });
	});
});

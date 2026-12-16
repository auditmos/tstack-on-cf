import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { createRootRoute } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { getRouter } from "./router";

// The generated tree pulls in every route; only the router's wiring is under test.
vi.mock("./routeTree.gen", () => ({ routeTree: createRootRoute() }));

/** Reports the query client its subtree resolves. */
function Probe({ onClient }: { onClient: (client: QueryClient) => void }) {
	onClient(useQueryClient());
	return null;
}

it("gives everything under the router the query client its loaders use", () => {
	const router = getRouter();
	const { Wrap } = router.options;
	let seen: QueryClient | undefined;

	expect(Wrap).toBeDefined();
	if (Wrap) {
		render(
			<Wrap>
				<Probe
					onClient={(client) => {
						seen = client;
					}}
				/>
			</Wrap>,
		);
	}

	expect(seen).toBe(router.options.context.queryClient);
});

import { createFileRoute } from "@tanstack/react-router";
import { ClientsPage } from "@/components/clients/clients-page";
import { clientsQueryOptions, parseClientsSearch } from "@/components/clients/clients-query";

export const Route = createFileRoute("/clients")({
	validateSearch: parseClientsSearch,
	loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
	loader: async ({ context: { queryClient }, deps: { page } }) => {
		await queryClient.query(clientsQueryOptions(page));
	},
	pendingComponent: () => (
		<output className="block p-6 text-center text-muted-foreground">Loading clients…</output>
	),
	component: ClientsRoute,
});

function ClientsRoute() {
	const { page } = Route.useLoaderDeps();
	return <ClientsPage page={page} />;
}

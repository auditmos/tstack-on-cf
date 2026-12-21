import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { listClients } from "@/core/functions/client-functions";
import type { Client } from "@/db/client";
import { ClientsPage } from "./clients-page";
import { clientsQueryOptions } from "./clients-query";

interface LinkProps {
	to: string;
	search?: { page?: number };
	children: React.ReactNode;
}

// Links are the only thing the page needs from the router, and no route is under
// test here.
vi.mock("@tanstack/react-router", () => ({
	Link: ({ to, search, children }: LinkProps) => (
		<a href={search?.page ? `${to}?page=${search.page}` : to}>{children}</a>
	),
}));

vi.mock("@/core/functions/client-functions", () => ({ listClients: vi.fn() }));

/** What the REST API answers to the create request. */
function stubApi(answerCreate: () => Response) {
	vi.stubGlobal("fetch", vi.fn(answerCreate));
}

/** A database of `count` clients, answering the page it is asked for. */
function stubClients(count: number) {
	const clients: Client[] = Array.from({ length: count }, (_, i) => ({
		id: `0b9f3c1e-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
		name: `Name${i + 1}`,
		surname: `Surname${i + 1}`,
		email: `client${i + 1}@example.com`,
	}));
	vi.mocked(listClients).mockImplementation(async ({ data: { limit = 10, offset = 0 } }) => {
		const data = clients.slice(offset, offset + limit);
		const hasMore = offset + data.length < count;
		return { data, pagination: { total: count, limit, offset, hasMore } };
	});
}

function renderPage({
	page = 1,
	queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
} = {}) {
	return render(
		<QueryClientProvider client={queryClient}>
			<ClientsPage page={page} />
		</QueryClientProvider>,
	);
}

/** Opens the dialog and submits it the way a user does. */
async function submitNewClient() {
	fireEvent.click(await screen.findByRole("button", { name: /add client/i }));
	fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada" } });
	fireEvent.change(screen.getByLabelText("Surname"), { target: { value: "Lovelace" } });
	fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example" } });
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
}

/** The text of whatever an input's aria-describedby points at. */
function descriptionOf(input: HTMLElement): string | null {
	const id = input.getAttribute("aria-describedby");
	return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

beforeEach(() => {
	vi.mocked(listClients).mockReset();
	stubClients(0);
});

it("reads the prefetched client list without fetching it again", async () => {
	const queryClient = new QueryClient();
	await queryClient.query(clientsQueryOptions(1));

	renderPage({ queryClient });

	expect(screen.getByText("0 clients")).toBeTruthy();
	expect(listClients).toHaveBeenCalledTimes(1);
});

it("names the client in its edit and delete buttons", async () => {
	stubClients(2);
	renderPage();

	expect(await screen.findByRole("button", { name: "Edit Name1 Surname1" })).toBeTruthy();
	expect(screen.getByRole("button", { name: "Delete Name1 Surname1" })).toBeTruthy();
	expect(screen.getByRole("button", { name: "Edit Name2 Surname2" })).toBeTruthy();
	expect(screen.getByRole("columnheader", { name: "Actions" })).toBeTruthy();
});

describe("clients page paging", () => {
	const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");

	it("shows no paging while every client fits on one page", async () => {
		stubClients(10);
		renderPage();

		expect(await screen.findByText("client10@example.com")).toBeTruthy();
		expect(screen.queryByRole("navigation")).toBeNull();
	});

	// The seed adds ten clients, so the first one added by hand is the eleventh.
	it("leads from the first page to the eleventh client", async () => {
		stubClients(11);
		const { unmount } = renderPage();

		expect(await screen.findByText("Page 1 of 2")).toBeTruthy();
		expect(screen.queryByText("client11@example.com")).toBeNull();
		expect(href("Next")).toBe("/clients?page=2");
		expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
		unmount();

		renderPage({ page: 2 });
		expect(await screen.findByText("client11@example.com")).toBeTruthy();
		expect(screen.getByText("Page 2 of 2")).toBeTruthy();
		expect(href("Previous")).toBe("/clients");
		expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
	});

	// Deleting the only client of the last page leaves the user on a page that is gone.
	it("leads back to the last page from one past the end", async () => {
		stubClients(20);
		renderPage({ page: 7 });

		expect(await screen.findByText("No clients on this page.")).toBeTruthy();
		expect(href("Previous")).toBe("/clients?page=2");
		expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
	});
});

describe("clients page form errors", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("shows an error the API attributes to a field under that field", async () => {
		stubApi(() =>
			Response.json(
				{ error: "Invalid email format", code: "VALIDATION", field: "email" },
				{ status: 400 },
			),
		);
		renderPage();

		await submitNewClient();

		const email = screen.getByLabelText("Email");
		await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
		expect(descriptionOf(email)).toBe("Invalid email format");
		expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBeNull();
	});

	it("clears a failed save's error when the dialog is reopened", async () => {
		stubApi(() =>
			Response.json(
				{ error: "Invalid email format", code: "VALIDATION", field: "email" },
				{ status: 400 },
			),
		);
		renderPage();
		await submitNewClient();
		expect(await screen.findByText("Invalid email format")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		fireEvent.click(await screen.findByRole("button", { name: /add client/i }));

		expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBeNull();
		expect(screen.queryByText("Invalid email format")).toBeNull();
	});

	it("shows an error with no field once, for the whole form", async () => {
		stubApi(() => new Response("<html>502 Bad Gateway</html>", { status: 502 }));
		renderPage();

		await submitNewClient();

		expect(await screen.findByText("Failed to create client")).toBeTruthy();
		for (const label of ["Name", "Surname", "Email"]) {
			expect(screen.getByLabelText(label).getAttribute("aria-invalid")).toBeNull();
		}
	});

	// A user cannot fix a 500 themselves; the id is what they quote to whoever
	// can, and it matches the server's log line.
	it("shows the request id to quote with a whole-form error", async () => {
		stubApi(() =>
			Response.json({ error: "Internal server error", requestId: "req-500" }, { status: 500 }),
		);
		renderPage();

		await submitNewClient();

		expect(await screen.findByText("Internal server error")).toBeTruthy();
		expect(screen.getByText("req-500")).toBeTruthy();
	});

	it("leaves the request id out of an error shown under a field", async () => {
		stubApi(() =>
			Response.json(
				{ error: "Invalid email format", code: "VALIDATION", field: "email", requestId: "req-400" },
				{ status: 400 },
			),
		);
		renderPage();

		await submitNewClient();

		expect(await screen.findByText("Invalid email format")).toBeTruthy();
		expect(screen.queryByText("req-400")).toBeNull();
	});
});

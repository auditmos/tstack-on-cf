import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { listClients } from "@/core/functions/client-functions";
import { ClientsPage } from "./clients-page";
import { clientsQueryOptions } from "./clients-query";

// The page's back link is the only thing it needs from the router, and no route
// is under test here.
vi.mock("@tanstack/react-router", () => ({
	Link: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/core/functions/client-functions", () => ({ listClients: vi.fn() }));

/** What the REST API answers to the create request. */
function stubApi(answerCreate: () => Response) {
	vi.stubGlobal("fetch", vi.fn(answerCreate));
}

function renderPage(
	queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
	return render(
		<QueryClientProvider client={queryClient}>
			<ClientsPage />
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
	vi.mocked(listClients)
		.mockReset()
		.mockResolvedValue({
			data: [],
			pagination: { total: 0, limit: 10, offset: 0, hasMore: false },
		});
});

it("reads the prefetched client list without fetching it again", async () => {
	const queryClient = new QueryClient();
	await queryClient.query(clientsQueryOptions);

	renderPage(queryClient);

	expect(screen.getByText("0 clients")).toBeTruthy();
	expect(listClients).toHaveBeenCalledTimes(1);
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

import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { type MockInstance, vi } from "vitest";
import { DefaultCatchBoundary } from "@/components/default-catch-boundary";
import { AppError } from "@/core/errors";

// The boundary needs a router only for its buttons; what it logs does not.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useRouter: () => ({ invalidate: () => {} }),
	useMatch: () => false,
	Link: ({ children }: { children?: React.ReactNode }) => children,
}));

/**
 * The root `errorComponent` (`src/routes/__root.tsx`) also renders on the
 * server, for a loader that fails during SSR. There a console call would write
 * a line that is neither JSON nor redacted, beside the one `unhandled_error`
 * record `serverFnErrors` writes for a failed server function, so the boundary
 * logs nothing.
 */
const THROWN = [
	["a database error", new Error("Failed query: select … params: s3cr3t-pass-123")],
	["an AppError", new AppError("Internal server error", "INTERNAL", 500)],
	["a thrown string", "boom"],
] as const;

const CONSOLE_METHODS = ["error", "warn", "log", "info", "debug"] as const;

let spies: MockInstance[] = [];

beforeEach(() => {
	spies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
});

afterEach(() => {
	for (const spy of spies) spy.mockRestore();
});

function consoleCalls(): unknown[][] {
	return spies.flatMap((spy) => spy.mock.calls);
}

describe("DefaultCatchBoundary logs nothing", () => {
	it.each(THROWN)("when it renders %s on the server", (_label, error) => {
		const html = renderToString(<DefaultCatchBoundary error={error} reset={() => {}} />);

		expect(html).toContain("Something went wrong");
		expect(consoleCalls()).toEqual([]);
	});

	it.each(THROWN)("when it renders %s in the browser", (_label, error) => {
		render(<DefaultCatchBoundary error={error} reset={() => {}} />);

		expect(screen.getByText("Something went wrong")).toBeTruthy();
		expect(consoleCalls()).toEqual([]);
	});
});

import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { vi } from "vitest";
import { ThemeProvider } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";

const page = (
	<ThemeProvider>
		<ThemeToggle />
	</ThemeProvider>
);

/** The server's HTML: with no `window`, the provider cannot read the stored choice. */
function serverHtml(): string {
	vi.stubGlobal("window", undefined);
	try {
		return renderToString(page);
	} finally {
		vi.unstubAllGlobals();
	}
}

describe("theme controls on a page the server rendered", () => {
	it.each([
		{ stored: null, icon: "lucide-monitor" },
		{ stored: "system", icon: "lucide-monitor" },
		{ stored: "light", icon: "lucide-sun" },
		{ stored: "dark", icon: "lucide-moon" },
	])("hydrate without an error, then show the choice, with $stored stored", async (given) => {
		localStorage.clear();
		if (given.stored) localStorage.setItem("ui-theme", given.stored);
		const container = document.createElement("div");
		container.innerHTML = serverHtml();
		expect(container.innerHTML).toContain("lucide-monitor");

		const errors: unknown[] = [];
		const root = await act(async () =>
			hydrateRoot(container, page, { onRecoverableError: (error) => errors.push(error) }),
		);

		expect(errors).toEqual([]);
		expect(container.innerHTML).toContain(given.icon);
		act(() => root.unmount());
	});
});

import { render } from "@testing-library/react";
import { ErrorPageTheme, ThemeProvider } from "@/components/theme";
import { preferColorScheme } from "@/dom-shims";

/**
 * `ErrorPageTheme` is what `src/routes/__root.tsx` renders around its error
 * page. The root's error component replaces the root component, so the
 * `ThemeProvider` of the normal page is not there; this wrapper is the error
 * page's only source of the `<html>` theme class.
 *
 * Assumptions:
 * - The choice is `ui-theme` in `localStorage`; "none" means the key is absent.
 * - The system preference is the stubbed `prefers-color-scheme` (dom-shims).
 * - The class lands on `document.documentElement` after mount; Testing
 *   Library's `render` flushes effects, so it is there when `render` returns.
 * - A stored value outside dark/light/system has no rule of its own: the error
 *   page gives what `ThemeProvider` gives it on the normal page, configured as
 *   `RootComponent` in `__root.tsx` configures it.
 * - Not tested here: the theme toggle and the normal page (`theme.test.tsx`).
 */

const root = document.documentElement;
const STORAGE_KEY = "ui-theme";
const SCHEMES = ["dark", "light"] as const;

type Scheme = (typeof SCHEMES)[number];

function choose(stored: string | null, system: Scheme): void {
	if (stored !== null) localStorage.setItem(STORAGE_KEY, stored);
	preferColorScheme(system);
}

/** The `<html>` class once a page under `page` has mounted, then unmounts it. */
function htmlClassUnder(page: (children: React.ReactNode) => React.ReactNode): string {
	root.className = "";
	const { unmount } = render(page(<p>Something went wrong</p>));
	const className = root.className;
	unmount();
	return className;
}

const errorPage = (children: React.ReactNode) => <ErrorPageTheme>{children}</ErrorPageTheme>;

const normalPage = (children: React.ReactNode) => (
	<ThemeProvider
		attribute="class"
		defaultTheme="system"
		enableSystem
		disableTransitionOnChange={false}
	>
		{children}
	</ThemeProvider>
);

describe("ErrorPageTheme", () => {
	beforeEach(() => {
		localStorage.clear();
		root.className = "";
	});

	describe("applies the theme chosen on the site", () => {
		it.each(
			SCHEMES.flatMap((system) => [
				{ stored: "dark", system, expected: "dark" },
				{ stored: "light", system, expected: "light" },
				{ stored: "system", system, expected: system },
				{ stored: null, system, expected: system },
			]),
		)("ui-theme $stored, system $system: <html> is $expected", ({ stored, system, expected }) => {
			choose(stored, system);

			expect(htmlClassUnder(errorPage)).toBe(expected);
		});
	});

	describe("treats any other stored value as the normal page does", () => {
		it.each(
			["", "blue", "Dark", "DARK", "System"].flatMap((stored) =>
				SCHEMES.map((system) => ({ stored, system })),
			),
		)("ui-theme $stored, system $system", ({ stored, system }) => {
			choose(stored, system);
			const onNormalPage = htmlClassUnder(normalPage);

			expect(onNormalPage).not.toBe("");
			expect(htmlClassUnder(errorPage)).toBe(onNormalPage);
		});
	});
});

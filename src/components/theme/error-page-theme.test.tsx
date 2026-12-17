import { CatchBoundary } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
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

/** What `DOMTokenList` refuses inside a token: ASCII whitespace. */
const ASCII_WHITESPACE = [" ", "\t", "\n", "\f", "\r"];

/** Whitespace beyond ASCII, which a class name may hold. */
const OTHER_WHITESPACE = ["\u00a0", "\u2003", "\u3000"];

/** Each character alone, before a theme, after each theme and between words. */
function cases(characters: string[]): { stored: string; label: string; system: Scheme }[] {
	return characters
		.flatMap((c) => [c, `${c}dark`, `dark${c}`, `light${c}`, `system${c}`, `a${c}b`])
		.flatMap((stored) => SCHEMES.map((system) => ({ stored, label: visible(stored), system })));
}

/** A test name that shows every character, `"\u00a0"` rather than a blank. */
function visible(value: string): string {
	return JSON.stringify(value).replace(
		/[^\x20-\x7e]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);
}

/**
 * Renders the error page under the router's own boundary, as the root route
 * has it, and returns what escaped the page: an error the router would answer
 * by rendering the error page again.
 */
function renderUnderRootBoundary(): unknown[] {
	const escaped: unknown[] = [];
	root.className = "";
	render(
		<CatchBoundary
			getResetKey={() => 0}
			onCatch={(error) => escaped.push(error)}
			errorComponent={() => null}
		>
			<ErrorPageTheme>
				<p>Something went wrong</p>
			</ErrorPageTheme>
		</CatchBoundary>,
	);
	return escaped;
}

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

	// `ThemeProvider` puts the stored value on `<html>` with `classList.add`,
	// which throws for a token holding ASCII whitespace. On the normal page that
	// throw brings up the error page; if it escaped the error page too, the
	// router would render the error page again, and fail again, without end.
	describe("keeps the error page up whatever ui-theme holds", () => {
		beforeEach(() => {
			// React reports each error a boundary catches on console.error.
			vi.spyOn(console, "error").mockImplementation(() => {});
		});

		afterEach(() => {
			vi.restoreAllMocks();
		});

		it.each(cases(ASCII_WHITESPACE))(
			"ui-theme $label, system $system: nothing escapes, <html> gets no theme class",
			({ stored, system }) => {
				choose(stored, system);

				expect(renderUnderRootBoundary()).toEqual([]);
				expect(screen.queryByText("Something went wrong")).not.toBeNull();
				expect(root.className).toBe("");
			},
		);

		it.each(cases(OTHER_WHITESPACE))(
			"ui-theme $label, system $system: nothing escapes, <html> as on the normal page",
			({ stored, system }) => {
				choose(stored, system);
				const onNormalPage = htmlClassUnder(normalPage);

				expect(renderUnderRootBoundary()).toEqual([]);
				expect(screen.queryByText("Something went wrong")).not.toBeNull();
				expect(root.className).toBe(onNormalPage);
			},
		);
	});
});

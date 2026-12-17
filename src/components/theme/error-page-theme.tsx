import * as React from "react";
import { ThemeProvider } from "./theme-provider";

interface ErrorPageThemeProps {
	children: React.ReactNode;
}

/**
 * The theme of the root's error page. That page renders in place of the root
 * component, so the normal page's `ThemeProvider` is not above it; this one is
 * configured as `RootComponent` in `src/routes/__root.tsx` configures that.
 *
 * Whatever `ui-theme` holds, the page stays up. A stored value `<html>` cannot
 * take as a class (one holding whitespace) makes `ThemeProvider` throw; on the
 * normal page that throw is what brings up this page, and escaping here it
 * would bring this page up again, without end. So a failing theme leaves the
 * page as it would be without one: rendered, with no theme class.
 */
export function ErrorPageTheme({ children }: ErrorPageThemeProps) {
	return (
		<WithoutThemeOnFailure page={children}>
			<ThemeProvider
				attribute="class"
				defaultTheme="system"
				enableSystem
				disableTransitionOnChange={false}
			>
				{children}
			</ThemeProvider>
		</WithoutThemeOnFailure>
	);
}

interface WithoutThemeOnFailureProps {
	page: React.ReactNode;
	children: React.ReactNode;
}

/** Renders `children`; once anything in them throws, `page` alone instead. */
class WithoutThemeOnFailure extends React.Component<
	WithoutThemeOnFailureProps,
	{ failed: boolean }
> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	render(): React.ReactNode {
		return this.state.failed ? this.props.page : this.props.children;
	}
}

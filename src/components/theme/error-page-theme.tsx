import type * as React from "react";
import { ThemeProvider } from "./theme-provider";

interface ErrorPageThemeProps {
	children: React.ReactNode;
}

/**
 * The theme of the root's error page. That page renders in place of the root
 * component, so the normal page's `ThemeProvider` is not above it; this one is
 * configured as `RootComponent` in `src/routes/__root.tsx` configures that.
 */
export function ErrorPageTheme({ children }: ErrorPageThemeProps) {
	return (
		<ThemeProvider
			attribute="class"
			defaultTheme="system"
			enableSystem
			disableTransitionOnChange={false}
		>
			{children}
		</ThemeProvider>
	);
}

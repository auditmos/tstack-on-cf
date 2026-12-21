import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { localSecrets, requireMode } from "./scripts/vite-guards.ts";

const config = defineConfig({
	environments: {
		client: { build: { manifest: true } },
	},
	// Path aliases come from tsconfig.json
	resolve: { tsconfigPaths: true },
	plugins: [
		// First, so a build that names no mode stops before anything reads the config
		requireMode,
		localSecrets,
		cloudflare({
			viteEnvironment: {
				name: "ssr",
			},
		}),
		tailwindcss(),
		tanstackStart({
			srcDirectory: "src",
			start: { entry: "./start.tsx" },
			server: { entry: "./server.ts" },
		}),
		viteReact(),
	],
});

export default config;

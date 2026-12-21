import { defineConfig } from "taze";

export default defineConfig({
	mode: "minor",
	// Only the tests import it, to run on the copy TanStack Start sends results
	// with: it follows router-core's range (server-fn-errors.test.ts checks it).
	// pnpm gives Start the version named here, so a bump would change it there.
	exclude: ["seroval"],
});

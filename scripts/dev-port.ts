/** The port `vite dev` serves on: `PORT` when it names one, as portless sets it, else 3000. */
export function devPort(value: string | undefined): number {
	return Number(value) || 3000;
}

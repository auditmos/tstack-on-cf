import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Rgb = readonly [number, number, number];

const read = (file: string) => readFileSync(resolve(__dirname, file), "utf8");
const css = read("styles.css");

const WHITE: Rgb = [1, 1, 1];
const BLACK: Rgb = [0, 0, 0];

/** The declared value of a theme variable, from the one block with that selector. */
function declared(selector: ":root" | ".dark", name: string): string {
	const block = css.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "";
	const values = [...block.matchAll(new RegExp(`^\\s*--${name}:\\s*(.+);$`, "gm"))];
	expect(values, `--${name} in ${selector}`).toHaveLength(1);
	return values[0]?.[1] ?? "";
}

const clip = (value: number) => Math.min(1, Math.max(0, value));

/** `oklch(L C H)` to gamma-encoded sRGB, clipped to the gamut. */
function toSrgb(oklch: string): Rgb {
	const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(oklch);
	expect(match, oklch).not.toBeNull();
	const [lightness = 0, chroma = 0, hue = 0] = (match ?? []).slice(1).map(Number);
	const a = chroma * Math.cos((hue * Math.PI) / 180);
	const b = chroma * Math.sin((hue * Math.PI) / 180);
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const encode = (linear: number) => {
		const value = clip(linear);
		return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
	};
	return [
		encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	];
}

const color = (selector: ":root" | ".dark", name: string) => toSrgb(declared(selector, name));

function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
	const mix = (index: 0 | 1 | 2) => top[index] * alpha + bottom[index] * (1 - alpha);
	return [mix(0), mix(1), mix(2)];
}

/** WCAG 2 relative luminance. */
function luminance(rgb: Rgb): number {
	const linear = (value: number) =>
		value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

function contrast(one: Rgb, other: Rgb): number {
	const [first, second] = [luminance(one), luminance(other)];
	return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe("the contrast calculation", () => {
	it("gives the known ratios", () => {
		expect(contrast(WHITE, BLACK)).toBeCloseTo(21, 5);
		expect(contrast(toSrgb("oklch(1 0 0)"), toSrgb("oklch(0 0 0)"))).toBeCloseTo(21, 2);
		// #767676, the lightest grey that passes 4.5:1 on white.
		const grey = 0x76 / 255;
		expect(contrast([grey, grey, grey], WHITE)).toBeCloseTo(4.54, 2);
		// Half-transparent white over black is #808080 when blended in sRGB.
		expect(over(WHITE, 0.5, BLACK)).toEqual([0.5, 0.5, 0.5]);
	});

	it("gives the light theme's error text its 4.76:1", () => {
		expect(contrast(color(":root", "destructive"), color(":root", "background"))).toBeCloseTo(
			4.76,
			1,
		);
	});
});

describe("the destructive colour in the dark theme", () => {
	const destructive = color(".dark", "destructive");
	const background = color(".dark", "background");
	const card = color(".dark", "card");

	it("is shadcn's dark value", () => {
		expect(declared(".dark", "destructive")).toBe("oklch(0.704 0.191 22.216)");
	});

	it("is readable as error text on the background and on a card", () => {
		expect(contrast(destructive, background)).toBeGreaterThanOrEqual(4.5);
		expect(contrast(destructive, card)).toBeGreaterThanOrEqual(4.5);
	});

	it("is readable in the error page's alert description", () => {
		expect(read("components/ui/alert.tsx")).toContain("text-destructive/90");
		expect(contrast(over(destructive, 0.9, card), card)).toBeGreaterThanOrEqual(4.5);
	});

	it("shows the error page's icon on its circle", () => {
		expect(read("components/default-catch-boundary.tsx")).toContain("bg-destructive/10");
		expect(contrast(destructive, over(destructive, 0.1, card))).toBeGreaterThanOrEqual(3);
	});

	it("leaves white text readable on the destructive button", () => {
		expect(read("components/ui/button.tsx")).toContain("dark:bg-destructive/60");
		expect(contrast(WHITE, over(destructive, 0.6, background))).toBeGreaterThanOrEqual(4.5);
	});
});

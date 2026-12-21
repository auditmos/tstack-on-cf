/**
 * Test data, shared by the tests of every place that turns the database
 * settings into a connection (#51): the builder, `getDb()`, the Worker entry
 * and the seed script. Nothing in the app imports it.
 */
import type { DatabaseSettings } from "./connection-string";

const TEST_HOST = "db.test.invalid/testdb?sslmode=require";

/** Credentials a URL would misread, so a leak of either form is easy to spot. */
export const TEST_USERNAME = "p@w:secret123";
export const TEST_PASSWORD = "p/w#s3cr3t-123";

/** Whether `text` holds either test credential, as stored, percent-encoded, or any part past its first characters. */
export function holdsTestCredential(text: string): boolean {
	return [
		TEST_USERNAME,
		TEST_PASSWORD,
		encodeURIComponent(TEST_USERNAME),
		encodeURIComponent(TEST_PASSWORD),
	]
		.concat(["secret123", "s3cr3t-123"])
		.some((form) => text.includes(form));
}

/**
 * Hosts no connection can be opened to, one of each kind: two that `new URL`
 * rejects, and the rest that it accepts and `neon()`, reading the host as a
 * domain or an IPv4 address, rejects with the whole string in its message (when
 * called, or since 1.2 at the first query).
 */
export const HOSTS_WITHOUT_CONNECTION = [
	{ kind: "a space (new URL rejects)", host: "bad host/db" },
	{ kind: "a port out of range (new URL rejects)", host: "h:99999/db" },
	{ kind: "an invalid percent sequence", host: "db%zz.test.invalid/testdb" },
	{ kind: "an encoded space", host: "h%20x/db" },
	{ kind: "an encoded slash", host: "h%2Fx/db" },
	{ kind: "an encoded NUL", host: "h%00x/db" },
	{ kind: "an encoded at sign", host: "h%40x/db" },
	{ kind: "an encoded percent", host: "h%25x/db" },
	{ kind: "an IPv4 octet over 255", host: "999.1.1.1/db" },
	{ kind: "five IPv4 parts", host: "1.2.3.4.5/db" },
];

/**
 * Every way a setting can lack a value, in each of the three places, and all
 * three at once. A secret that was never set is `undefined` at runtime,
 * whatever `Env` says.
 */
export const SETTINGS_WITHOUT_VALUE: { label: string; settings: DatabaseSettings }[] = [
	...(["host", "username", "password"] as const).flatMap((name) =>
		[
			{ form: "empty", value: "" },
			{ form: "unset", value: undefined },
			{ form: "null", value: null as unknown as undefined },
		].map(({ form, value }) => ({
			label: `${name} ${form}`,
			settings: {
				host: TEST_HOST,
				username: TEST_USERNAME,
				password: TEST_PASSWORD,
				[name]: value,
			},
		})),
	),
	{
		label: "all three unset",
		settings: { host: undefined, username: undefined, password: undefined },
	},
];

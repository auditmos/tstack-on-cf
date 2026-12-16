/**
 * Test data, shared by the tests of every place that turns the database
 * settings into a connection (#51): the builder, `getDb()`, the Worker entry
 * and the seed script. Nothing in the app imports it.
 */
import type { DatabaseSettings } from "./connection-string";

const TEST_HOST = "db.test.invalid/testdb?sslmode=require";

/** Credentials a URL would misread, so a leak of either form is easy to spot. */
const TEST_USERNAME = "p@w:secret123";
const TEST_PASSWORD = "p/w#s3cr3t-123";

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

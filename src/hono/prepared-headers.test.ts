import { HTTPException } from "hono/http-exception";
import { apiHono } from "./api";

/**
 * How `onErrorHandler` adds an `HTTPException`'s prepared headers to the ones
 * already set (#54): every `Set-Cookie` is kept beside the context's, `Vary`
 * values are merged, `X-Request-Id` and the headers of the old body are
 * ignored, and any other header replaces one of the same name. Header names
 * match whatever their case, and a header set before the throw counts whether
 * it was set with `c.header` or on `c.res.headers` (as Hono's `cors` does).
 */

type HeaderList = [name: string, value: string][];

/** Where a middleware puts the headers it sets before the throw. */
type Store = "c.header" | "c.res.headers";

interface MergeCase {
	name: string;
	/** Headers a middleware appends before the throw. */
	context?: HeaderList;
	store?: Store;
	/** The prepared response's headers, appended in order. */
	prepared: HeaderList;
	/** Headers the request sends. */
	request?: Record<string, string>;
	/** Header → its value in the answer, or `null` when it must be absent. */
	expected: Record<string, string | null>;
	/** Every `Set-Cookie` of the answer, in order, when the case is about cookies. */
	cookies?: string[];
}

/** Each name as written in lower case, in its usual case, and in upper case. */
function nameForms(name: string): string[] {
	return [...new Set([name.toLowerCase(), name, name.toUpperCase()])];
}

const STORES: Store[] = ["c.header", "c.res.headers"];

/** The prepared headers that describe the old body, with a value each (#54's table). */
const OLD_BODY_HEADERS: HeaderList = [
	["Content-Type", "text/plain"],
	["Content-Length", "999"],
	["Content-Encoding", "gzip"],
	["Content-Language", "pl"],
	["Content-Location", "/old"],
	["Content-Disposition", 'attachment; filename="old.txt"'],
	["Content-Range", "bytes 0-1/2"],
	["Transfer-Encoding", "chunked"],
	["ETag", '"abc"'],
	["Last-Modified", "Wed, 21 Oct 2015 07:28:00 GMT"],
];

const OLD_BODY_CASES: MergeCase[] = OLD_BODY_HEADERS.flatMap(([header, value]) =>
	nameForms(header).map((name) => ({
		name: `ignores a prepared ${name}`,
		prepared: [[name, value]] satisfies HeaderList,
		expected: { [header]: null },
	})),
);

const REQUEST_ID_CASES: MergeCase[] = nameForms("X-Request-Id").flatMap((name): MergeCase[] => [
	{
		name: `ignores a prepared ${name}, keeping the one the caller sent`,
		prepared: [[name, "upstream"]],
		request: { "X-Request-Id": "mine" },
		expected: { "X-Request-Id": "mine" },
	},
	{
		name: `ignores a prepared ${name}, keeping the generated one`,
		prepared: [[name, "upstream"]],
		expected: {},
	},
]);

const COOKIE_CASES: MergeCase[] = nameForms("Set-Cookie").flatMap((name) =>
	STORES.flatMap((store) => [
		{
			name: `keeps two prepared ${name} beside the context's cookie (${store})`,
			context: [["Set-Cookie", "ctx=0"]],
			store,
			prepared: [
				[name, "a=1"],
				[name, "b=2"],
			],
			expected: {},
			cookies: ["ctx=0", "a=1", "b=2"],
		},
		{
			name: `keeps one prepared ${name} beside two of the context's (${store})`,
			context: [
				["Set-Cookie", "ctx=0"],
				["Set-Cookie", "ctx2=0"],
			],
			store,
			prepared: [[name, "a=1"]],
			expected: {},
			cookies: ["ctx=0", "ctx2=0", "a=1"],
		},
		{
			name: `keeps the context's cookies when nothing is prepared (${store})`,
			context: [
				["Set-Cookie", "ctx=0"],
				["Set-Cookie", "ctx2=0"],
			],
			store,
			prepared: [],
			expected: {},
			cookies: ["ctx=0", "ctx2=0"],
		},
		{
			name: `keeps a prepared ${name} whose name the context also sets, and its attributes (${store})`,
			context: [["Set-Cookie", "a=0; Path=/"]],
			store,
			prepared: [
				[name, "a=1; Path=/; HttpOnly; Expires=Wed, 21 Oct 2015 07:28:00 GMT"],
				[name, "b=2"],
			],
			expected: {},
			cookies: [
				"a=0; Path=/",
				"a=1; Path=/; HttpOnly; Expires=Wed, 21 Oct 2015 07:28:00 GMT",
				"b=2",
			],
		},
	]),
);

const COOKIE_ONLY_PREPARED: MergeCase[] = nameForms("Set-Cookie").map((name) => ({
	name: `keeps two prepared ${name} when the context sets none`,
	prepared: [
		[name, "a=1"],
		[name, "b=2"],
	],
	expected: {},
	cookies: ["a=1", "b=2"],
}));

const VARY_CASES: MergeCase[] = nameForms("Vary").flatMap((name) => [
	{
		name: `takes a prepared ${name} when none was set`,
		prepared: [[name, "Accept"]],
		expected: { Vary: "Accept" },
	},
	{
		name: `adds nothing for an empty prepared ${name}`,
		prepared: [[name, ""]],
		expected: { Vary: null },
	},
	...STORES.flatMap((store): MergeCase[] => [
		{
			name: `adds a prepared ${name}: * as one more value (${store})`,
			context: [["Vary", "Origin"]],
			store,
			prepared: [[name, "*"]],
			expected: { Vary: "Origin, *" },
		},
		{
			name: `keeps the Vary set before when the prepared ${name} is empty (${store})`,
			context: [["Vary", "Origin"]],
			store,
			prepared: [[name, ""]],
			expected: { Vary: "Origin" },
		},
		{
			name: `adds a prepared ${name} to the Vary set before (${store})`,
			context: [["Vary", "Origin"]],
			store,
			prepared: [[name, "Accept"]],
			expected: { Vary: "Origin, Accept" },
		},
		{
			name: `adds each value of a prepared ${name} list once (${store})`,
			context: [["Vary", "Origin, Accept-Encoding"]],
			store,
			prepared: [[name, "accept-encoding ,Accept,, Origin"]],
			expected: { Vary: "Origin, Accept-Encoding, Accept" },
		},
		{
			name: `adds every prepared ${name} line (${store})`,
			context: [["Vary", "Origin"]],
			store,
			prepared: [
				[name, "Accept"],
				[name, "Cookie"],
			],
			expected: { Vary: "Origin, Accept, Cookie" },
		},
		{
			name: `keeps the Vary set before when ${name} is not prepared (${store})`,
			context: [["Vary", "Origin"]],
			store,
			prepared: [],
			expected: { Vary: "Origin" },
		},
	]),
]);

/** Any header in no row of the table replaces one of the same name, as before #54. */
const OTHER_CASES: MergeCase[] = [
	["WWW-Authenticate", 'Bearer realm=""'],
	["Retry-After", "60"],
	["X-Custom", "prepared"],
].flatMap(([header = "", value = ""]) =>
	nameForms(header).flatMap((name) => [
		{
			name: `takes a prepared ${name}`,
			prepared: [[name, value]] satisfies HeaderList,
			expected: { [header]: value },
		},
		...STORES.map((store) => ({
			name: `a prepared ${name} replaces the one set before (${store})`,
			context: [[header, "context"]] satisfies HeaderList,
			store,
			prepared: [[name, value]] satisfies HeaderList,
			expected: { [header]: value },
		})),
	]),
);

const MERGE_CASES: MergeCase[] = [
	...OLD_BODY_CASES,
	...REQUEST_ID_CASES,
	...COOKIE_CASES,
	...COOKIE_ONLY_PREPARED,
	...VARY_CASES,
	...OTHER_CASES,
];

function preparedResponse(headers: HeaderList): Response {
	const prepared = new Headers();
	for (const [name, value] of headers) prepared.append(name, value);
	return new Response('{"error":"slow down"}', { status: 429, headers: prepared });
}

// Hono's router takes no route once it has matched a request, so these are
// added before any test sends one.
beforeAll(() => {
	apiHono.use("/test/merge/:index", async (c, next) => {
		const found = MERGE_CASES[Number(c.req.param("index"))];
		for (const [name, value] of found?.context ?? []) {
			if (found?.store === "c.res.headers") c.res.headers.append(name, value);
			else c.header(name, value, { append: true });
		}
		await next();
	});
	apiHono.get("/test/merge/:index", (c) => {
		const found = MERGE_CASES[Number(c.req.param("index"))];
		if (!found) return c.notFound();
		throw new HTTPException(429, { res: preparedResponse(found.prepared) });
	});
});

describe("an HTTPException's prepared headers", () => {
	it.each(MERGE_CASES)("$name", async (testCase) => {
		const res = await apiHono.request(`/api/test/merge/${MERGE_CASES.indexOf(testCase)}`, {
			headers: testCase.request ?? {},
		});
		const text = await res.text();

		expect(res.status).toBe(429);
		for (const [header, value] of Object.entries(testCase.expected)) {
			if (header.toLowerCase() === "content-type") continue;
			if (header.toLowerCase() === "content-length") continue;
			expect(res.headers.get(header)).toBe(value);
		}
		expect(res.headers.get("content-type")).toBe("application/json");
		const length = res.headers.get("content-length");
		if (length !== null) expect(Number(length)).toBe(new TextEncoder().encode(text).length);
		if (testCase.cookies) expect(res.headers.getSetCookie()).toEqual(testCase.cookies);
		const id = res.headers.get("x-request-id");
		expect(id).not.toBe("upstream");
		expect(JSON.parse(text)).toEqual({ error: "slow down", code: "RATE_LIMITED", requestId: id });
	});
});

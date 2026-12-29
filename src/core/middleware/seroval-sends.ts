/**
 * What seroval sends of a value, as far as `guardDeferred` needs to know it:
 * whether it reads the value through `Symbol.iterator`, and which well-known
 * symbols it sends beside an object's string keys. Written from seroval
 * 1.9's code; the table in `server-fn-errors-sync-walk.test.ts` asks the
 * installed seroval, so an upgrade that decides differently fails there.
 */

/**
 * Whether seroval sends `value` by what it is, never reading its
 * `Symbol.iterator`. seroval's `parseObject` takes an array first; its
 * `getObjectKind` then takes a value whose class (`serovalClass`) has a node
 * of its own (`SENT_BY_CLASS`), then a promise, any `ArrayBuffer` view (a
 * typed array or `DataView` subclass, and a `Float16Array`, which it then
 * refuses: the call fails) and an error by what they are; only a value past
 * all of them (a plain object, a class instance, a generator, a `Map`
 * subclass) is read through `Symbol.iterator`. The app's serialization
 * adapters, which seroval asks before the classes, are not asked here: none
 * takes an iterable today.
 */
export function sentByClass(value: object): boolean {
	if (Array.isArray(value)) return true;
	if (SENT_BY_CLASS.has(serovalClass(value))) return true;
	return value instanceof Promise || ArrayBuffer.isView(value) || value instanceof Error;
}

/**
 * The class seroval takes `value` for (`getObjectClass`): its prototype's
 * `constructor`, when that is the class the prototype belongs to. A
 * `constructor` property of `value`'s own is not read, and an object made
 * from an instance (`Object.create(map)`) has no class.
 */
function serovalClass(value: object): unknown {
	const prototype = Object.getPrototypeOf(value);
	const named: unknown = prototype?.constructor;
	if (typeof named !== "function" || named.prototype === prototype) return named;
	return undefined;
}

/**
 * The classes seroval's `getObjectKind` sends by a node of their own. Start
 * turns every seroval feature on, so those behind one (`RegExp`, the BigInt
 * typed arrays, `AggregateError`, `Temporal`'s) count.
 */
const SENT_BY_CLASS = /* @__PURE__ */ new Set<unknown>([
	Date,
	Error,
	EvalError,
	RangeError,
	ReferenceError,
	SyntaxError,
	TypeError,
	URIError,
	Number,
	Boolean,
	String,
	BigInt,
	ArrayBuffer,
	Int8Array,
	Int16Array,
	Int32Array,
	Uint8Array,
	Uint16Array,
	Uint32Array,
	Uint8ClampedArray,
	Float32Array,
	Float64Array,
	DataView,
	Map,
	Set,
	Promise,
	RegExp,
	BigInt64Array,
	BigUint64Array,
	AggregateError,
	.../* @__PURE__ */ temporalClasses(),
]);

/** `Temporal`'s classes seroval sends by their own node, where the runtime has `Temporal`. */
function temporalClasses(): unknown[] {
	const temporal = (globalThis as { Temporal?: Record<string, unknown> }).Temporal;
	if (temporal === undefined) return [];
	return [
		"Instant",
		"Duration",
		"PlainDate",
		"PlainDateTime",
		"PlainMonthDay",
		"PlainTime",
		"PlainYearMonth",
		"ZonedDateTime",
	].map((name) => temporal[name]);
}

/**
 * The well-known symbols seroval sends of an object beside its enumerable
 * string keys, each when it is `in` the object (seroval's `parseProperties`),
 * so a copy or a wrapper keeps what the original would have sent.
 */
const SENT_SYMBOLS = [
	Symbol.iterator,
	Symbol.asyncIterator,
	Symbol.toStringTag,
	Symbol.isConcatSpreadable,
];

export function sentSymbols(value: object): [symbol, unknown][] {
	return SENT_SYMBOLS.filter((symbol) => symbol in value).map((symbol) => [
		symbol,
		(value as Record<symbol, unknown>)[symbol],
	]);
}

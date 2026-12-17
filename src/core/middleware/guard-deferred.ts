import { sentByClass, sentSymbols } from "./seroval-sends";

/**
 * `value` with each thenable, `ReadableStream`, async iterable and sync
 * iterable in it replaced by a wrapper that delivers the same values, items
 * and chunks, but a failure (rejection, stream error, iterator throw) as what
 * `onFailure` returns for it. A sync iterable is an object seroval reads
 * through `Symbol.iterator` when it sends the result, so after the boundary
 * returned; one it sends by its class (an array, `Map`, `Set`, a typed array
 * it lists, …: `sentByClass`) is not one. An array is never wrapped, also
 * one with `Symbol.asyncIterator`: seroval sends it as an array, so the walk
 * follows it as one.
 *
 * The walk follows arrays, plain objects (prototype `Object.prototype` or
 * `null`), `Map` values and `Set` members, to any depth and through cycles,
 * and what a wrapper resolves or yields, and an iterable's own properties;
 * anything else (a class instance that is no iterable, a `Map` key) is left as
 * it is. A container on the way to a wrapper is copied, never changed, so
 * `value` comes back as the same object when there is nothing to wrap. One
 * source gets one wrapper, however often it is reached, so it fails once; one
 * whose wrapper cannot be built fails at each place, as a plain object does. A
 * rejected source is handled even when nothing awaits its wrapper.
 * `onFailure` is never called before `guardDeferred` returns; a getter the
 * walk reads now and that throws makes `guardDeferred` throw it, raw.
 */
export function guardDeferred(value: unknown, onFailure: (failure: unknown) => unknown): unknown {
	return walk(value, { onFailure, wrappers: new WeakMap(), late: false });
}

interface Session {
	onFailure: (failure: unknown) => unknown;
	/** The wrapper made for each source, so a source reached twice fails once. */
	wrappers: WeakMap<object, unknown>;
	/**
	 * Whether what is walked is sent after the first record: a promise's
	 * value, an async iterable's item, a stream's chunk, and what they hold.
	 * There seroval meeting a throw breaks the whole response, as the call has
	 * been answered, where in the first record it fails the call.
	 */
	late: boolean;
}

/** `session` for what is sent after the first record. */
function later(session: Session): Session {
	return session.late ? session : { ...session, late: true };
}

type ContainerKind = "array" | "object" | "map" | "set";

interface Container {
	kind: ContainerKind;
	/** Key and value of each slot the walk follows, in order; a `Set` member is both. */
	entries: [key: unknown, value: unknown][];
}

type SourceKind = "thenable" | "stream" | "iterable" | "syncIterable";

/** The containers reached from a root: each one's slots, the sources they hold, who holds whom. */
interface Scan {
	containers: Map<object, Container>;
	sources: Map<object, SourceKind>;
	/** The containers holding each container reached. */
	holders: Map<object, object[]>;
	/** The containers that hold a source themselves. */
	holding: object[];
}

function walk(value: unknown, session: Session): unknown {
	if (!isObject(value)) return value;
	const kind = sourceKind(value);
	if (kind !== undefined) return wrap(value, kind, session);
	if (containerKind(value) === undefined) return value;
	const found = scan(value);
	const changed = leadingToSources(found);
	if (!changed.has(value)) return value;

	const copies = new Map<object, object>();
	for (const original of changed) copies.set(original, emptyCopy(original));
	const replace = (slot: unknown): unknown => {
		if (!isObject(slot)) return slot;
		const copy = copies.get(slot);
		if (copy !== undefined) return copy;
		const source = found.sources.get(slot);
		return source === undefined ? slot : wrap(slot, source, session);
	};
	for (const [original, copy] of copies) {
		const container = found.containers.get(original);
		if (container === undefined) continue;
		for (const [key, slot] of container.entries) put(copy, container.kind, key, replace(slot));
	}
	return copies.get(value);
}

/** Every container reachable from `root` through the slots the walk follows, each read once. */
function scan(root: object): Scan {
	const found: Scan = {
		containers: new Map(),
		sources: new Map(),
		holders: new Map(),
		holding: [],
	};
	const todo: object[] = [root];
	for (let current = todo.pop(); current !== undefined; current = todo.pop()) {
		const kind = containerKind(current);
		if (kind === undefined || found.containers.has(current)) continue;
		const entries = entriesOf(current, kind);
		found.containers.set(current, { kind, entries });
		for (const [, slot] of entries) {
			if (isObject(slot)) todo.push(...follow(slot, current, found));
		}
	}
	return found;
}

/** Records `slot`, held by `holder`; gives it back when it is a container to read next. */
function follow(slot: object, holder: object, found: Scan): object[] {
	const kind = sourceKind(slot);
	if (kind !== undefined) {
		found.sources.set(slot, kind);
		found.holding.push(holder);
		return [];
	}
	if (containerKind(slot) === undefined) return [];
	const holders = found.holders.get(slot);
	if (holders === undefined) found.holders.set(slot, [holder]);
	else holders.push(holder);
	return [slot];
}

/** The containers a source can be reached from: those that hold one, and all that hold those. */
function leadingToSources({ holders, holding }: Scan): Set<object> {
	const changed = new Set(holding);
	const rising = [...changed];
	for (let current = rising.pop(); current !== undefined; current = rising.pop()) {
		for (const holder of holders.get(current) ?? []) {
			if (changed.has(holder)) continue;
			changed.add(holder);
			rising.push(holder);
		}
	}
	return changed;
}

function isObject(value: unknown): value is object {
	return (typeof value === "object" && value !== null) || typeof value === "function";
}

function sourceKind(value: object): SourceKind | undefined {
	if (typeof (value as { then?: unknown }).then === "function") return "thenable";
	// Before the async iterable: a stream is one too, where the runtime has that.
	if (typeof ReadableStream !== "undefined" && value instanceof ReadableStream) return "stream";
	// seroval sends an array as one, whatever iterators it has, so the walk follows it as a container.
	if (Array.isArray(value)) return undefined;
	if (typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function") {
		return "iterable";
	}
	if (
		typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function" &&
		!sentByClass(value)
	) {
		return "syncIterable";
	}
	return undefined;
}

function containerKind(value: object): ContainerKind | undefined {
	if (Array.isArray(value)) return "array";
	const prototype = Object.getPrototypeOf(value);
	if (prototype === Object.prototype || prototype === null) return "object";
	if (prototype === Map.prototype) return "map";
	if (prototype === Set.prototype) return "set";
	return undefined;
}

function entriesOf(container: object, kind: ContainerKind): Container["entries"] {
	switch (kind) {
		case "array": {
			const array = container as unknown[];
			const entries: Container["entries"] = [];
			for (let index = 0; index < array.length; index++) {
				if (index in array) entries.push([index, array[index]]);
			}
			return entries;
		}
		case "object":
			return [...Object.entries(container), ...sentSymbols(container)];
		case "map":
			return [...(container as Map<unknown, unknown>)];
		case "set":
			return [...(container as Set<unknown>)].map((member) => [member, member]);
	}
}

function emptyCopy(original: object): object {
	if (Array.isArray(original)) {
		const copy: unknown[] = [];
		copy.length = original.length;
		return copy;
	}
	if (original instanceof Map) return new Map();
	if (original instanceof Set) return new Set();
	return Object.create(Object.getPrototypeOf(original));
}

function put(copy: object, kind: ContainerKind, key: unknown, value: unknown): void {
	switch (kind) {
		case "array":
			(copy as unknown[])[key as number] = value;
			return;
		case "map":
			(copy as Map<unknown, unknown>).set(key, value);
			return;
		case "set":
			(copy as Set<unknown>).add(value);
			return;
		case "object":
			// Defined, not assigned, so a key such as `__proto__` stays an own property.
			Object.defineProperty(copy, key as PropertyKey, {
				value,
				enumerable: true,
				writable: true,
				configurable: true,
			});
	}
}

function wrap(source: object, kind: SourceKind, session: Session): unknown {
	const known = session.wrappers.get(source);
	if (known !== undefined) return known;
	const wrapper =
		kind === "thenable"
			? guardThenable(source as PromiseLike<unknown>, session)
			: kind === "stream"
				? guardStream(source as ReadableStream<unknown>, session)
				: guardIterable(
						source,
						kind === "iterable" ? Symbol.asyncIterator : Symbol.iterator,
						session,
					);
	session.wrappers.set(source, wrapper);
	return wrapper;
}

/**
 * A stream of `source`'s chunks, each walked, read only as its own reader
 * reads (no chunk is buffered ahead); its error, or a chunk's failed walk,
 * becomes `onFailure`'s answer, and cancelling it cancels `source`.
 */
function guardStream(source: ReadableStream<unknown>, session: Session): ReadableStream<unknown> {
	let reader: ReadableStreamDefaultReader<unknown> | undefined;
	return new ReadableStream(
		{
			async pull(controller) {
				let chunk: { done: boolean; value: unknown };
				try {
					reader ??= source.getReader();
					const read = await reader.read();
					chunk = {
						done: read.done,
						value: read.done ? undefined : walk(read.value, later(session)),
					};
				} catch (failure) {
					controller.error(session.onFailure(failure));
					return;
				}
				if (chunk.done) controller.close();
				else controller.enqueue(chunk.value);
			},
			cancel: (reason) => (reader ?? source).cancel(reason),
		},
		{ highWaterMark: 0 },
	);
}

/** The method an iterable is read through: `Symbol.asyncIterator`, or `Symbol.iterator` for a sync one. */
type Protocol = typeof Symbol.asyncIterator | typeof Symbol.iterator;

/** An iterator, as far as a wrapper calls it. */
type Steps = Partial<Record<"next" | "return" | "throw", (...args: unknown[]) => unknown>>;

/**
 * An iterable over what `source` yields, async or sync as `protocol` says, with
 * `source`'s own enumerable properties, walked, and the well-known symbols
 * seroval sends. An async one whose `source` has a `Symbol.iterator` too is
 * guarded sync through it as well, each iterator made by `source` itself (a
 * class reading a private field works). It has `source`'s
 * `Symbol.asyncDispose`, guarded (`guardDispose`), when `source` has one, so
 * `await using` on the server takes it. When `source` is its own iterator
 * (a generator), so is the wrapper: it has the `next`, `return` and `throw`
 * that `source` has (`guardSteps`), for a caller on the server. Else each
 * iterator it makes guards one `source` makes; a failure until it is made
 * (calling `[protocol]()`, reading what that returned) is `onFailure`'s too,
 * thrown. An async one sent after the first record (`Session.late`) rejects
 * its first step with it instead (`failedIterator`), so the rest of the
 * result still arrives. It is registered as `source`'s wrapper before the
 * properties are walked, so a property leading back to `source` gets it;
 * when building it fails, it is unregistered, so each place reaching
 * `source` reads it again and fails, as a plain object's walk does.
 */
function guardIterable(source: object, protocol: Protocol, session: Session): object {
	const wrapper = {};
	session.wrappers.set(source, wrapper);
	try {
		return buildIterable(wrapper, source, protocol, session);
	} catch (failure) {
		session.wrappers.delete(source);
		throw failure;
	}
}

/** Gives `wrapper` what `guardIterable` says, reading `source` once. */
function buildIterable(
	wrapper: object,
	source: object,
	protocol: Protocol,
	session: Session,
): object {
	const own = source as Steps;
	const isIterator = typeof own.next === "function";
	if (isIterator) guardSteps(wrapper, own, protocol, session);
	const symbols = new Map(sentSymbols(source));
	// seroval reads a sync iterator beside an async one: it is guarded too, made by `source` itself.
	const reads: Protocol[] = [protocol];
	if (protocol !== Symbol.iterator && typeof symbols.get(Symbol.iterator) === "function") {
		reads.push(Symbol.iterator);
	}
	for (const read of reads) {
		hide(wrapper, read, () => {
			// Up to the guarded iterator, as reading what `[read]()` returned can fail too.
			try {
				const made = (source as Record<Protocol, () => Steps>)[read]();
				if (isIterator && read === protocol && made === own) return wrapper;
				const iterator = {};
				hide(iterator, read, () => iterator);
				return guardSteps(iterator, made, read, session);
			} catch (failure) {
				const answer = session.onFailure(failure);
				// Sent after the first record, a throw would break the whole response: it fails the iteration.
				if (read === Symbol.asyncIterator && session.late) return failedIterator(answer);
				throw answer;
			}
		});
	}
	guardDispose(wrapper, source, session);
	const properties = walk(Object.fromEntries(Object.entries(source)), session) as object;
	for (const [key, value] of Object.entries(properties)) {
		// A guarded `next`, `return` or `throw` stays: `source`'s own is what it guards.
		if (!Object.hasOwn(wrapper, key)) put(wrapper, "object", key, value);
	}
	for (const [symbol, value] of symbols) {
		if (!Object.hasOwn(wrapper, symbol)) put(wrapper, "object", symbol, value);
	}
	return wrapper;
}

/**
 * Gives `wrapper` a `Symbol.asyncDispose` when `source` has one (a function),
 * so `await using` takes the wrapper as it takes `source`: it calls
 * `source`'s, on `source`, and a failure becomes `onFailure`'s answer.
 */
function guardDispose(wrapper: object, source: object, session: Session): void {
	if (typeof Symbol.asyncDispose !== "symbol") return;
	const dispose = (source as Partial<AsyncDisposable>)[Symbol.asyncDispose];
	if (typeof dispose !== "function") return;
	hide(wrapper, Symbol.asyncDispose, async () => {
		try {
			return await dispose.call(source);
		} catch (failure) {
			throw session.onFailure(failure);
		}
	});
}

/**
 * An async iterator whose first step rejects with `answer`, `onFailure`'s
 * answer to a failure while making it, and is done after, as a generator
 * that threw before its first `yield`.
 */
function failedIterator(answer: unknown): object {
	let failed = false;
	const iterator = {};
	hide(iterator, Symbol.asyncIterator, () => iterator);
	hide(iterator, "next", async () => {
		if (failed) return { done: true, value: undefined };
		failed = true;
		throw answer;
	});
	hide(iterator, "return", async (value?: unknown) => ({ done: true, value }));
	return iterator;
}

/**
 * Gives `target` the `next`, `return` and `throw` that `iterator` has, async
 * for `Symbol.asyncIterator`. Each calls `iterator`'s at once, whatever state a
 * step before it is in, so ending early reaches the source straight away. Its
 * step's value is walked, not awaited: a promise item stays a promise, and
 * later items still come. A failure, the source's or the walk's, becomes
 * `onFailure`'s answer. A sync one's first failure is its last step, as a
 * generator's is (seroval reads on to `done`): after it, `next` and `return`
 * answer done, `throw` throws, and `iterator` is not called again.
 */
function guardSteps(target: object, iterator: Steps, protocol: Protocol, session: Session): object {
	let failed = false;
	for (const name of ["next", "return", "throw"] as const) {
		if (name !== "next" && typeof iterator[name] !== "function") continue;
		const call = (args: unknown[]): unknown =>
			(iterator[name] as Steps["next"])?.apply(iterator, args);
		hide(
			target,
			name,
			protocol === Symbol.iterator
				? (...args: unknown[]) => {
						if (failed) return finished(name, args, session);
						try {
							return walkedStep(call(args), session);
						} catch (failure) {
							failed = true;
							throw session.onFailure(failure);
						}
					}
				: async (...args: unknown[]) => {
						try {
							return walkedStep(await call(args), later(session));
						} catch (failure) {
							throw session.onFailure(failure);
						}
					},
		);
	}
	return target;
}

/** What a sync wrapper's `name` answers once its source failed: done, as a finished generator. */
function finished(name: keyof Steps, args: unknown[], session: Session): IteratorResult<unknown> {
	if (name === "throw") throw session.onFailure(args[0]);
	return { done: true, value: name === "return" ? args[0] : undefined };
}

/** `step`, an iterator's result, with its value walked; done when its `done` is truthy, as seroval reads it. */
function walkedStep(step: unknown, session: Session): { done: boolean; value: unknown } {
	const { done, value } = step as IteratorResult<unknown>;
	return { done: Boolean(done), value: walk(value, session) };
}

/** Defines `key` on `target` not enumerable, so seroval's `Object.entries` does not send it. */
function hide(target: object, key: PropertyKey, value: unknown): void {
	Object.defineProperty(target, key, {
		value,
		writable: true,
		configurable: true,
		enumerable: false,
	});
}

/**
 * Settles like `source`, with its value walked and its failure, or the walk's,
 * replaced. It awaits `source` at once, so a failure is handled even when
 * nothing awaits the wrapper; the wrapper's own rejection is marked handled
 * for that case.
 */
function guardThenable(source: PromiseLike<unknown>, session: Session): Promise<unknown> {
	const guarded = (async () => {
		try {
			return walk(await source, later(session));
		} catch (failure) {
			throw session.onFailure(failure);
		}
	})();
	guarded.catch(() => undefined);
	return guarded;
}

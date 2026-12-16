/**
 * `value` with each thenable, `ReadableStream` and async iterable in it
 * replaced by a wrapper that delivers the same values, items and chunks, but
 * a failure (rejection, stream error, iterator throw) as what `onFailure`
 * returns for it.
 *
 * The walk follows arrays, plain objects (prototype `Object.prototype` or
 * `null`), `Map` values and `Set` members, to any depth and through cycles,
 * and what a wrapper resolves or yields, and an async iterable's own
 * properties; anything else (a class instance, a `Map` key) is left as it is. A container on the way to a wrapper is copied, never
 * changed, so `value` comes back as the same object when there is nothing to
 * wrap. One source gets one wrapper, however often it is reached, so it fails
 * once. A rejected source is handled even when nothing awaits its wrapper.
 * `onFailure` is never called before `guardDeferred` returns.
 */
export function guardDeferred(value: unknown, onFailure: (failure: unknown) => unknown): unknown {
	return walk(value, { onFailure, wrappers: new WeakMap() });
}

interface Session {
	onFailure: (failure: unknown) => unknown;
	/** The wrapper made for each source, so a source reached twice fails once. */
	wrappers: WeakMap<object, unknown>;
}

type ContainerKind = "array" | "object" | "map" | "set";

interface Container {
	kind: ContainerKind;
	/** Key and value of each slot the walk follows, in order; a `Set` member is both. */
	entries: [key: unknown, value: unknown][];
}

type SourceKind = "thenable" | "stream" | "iterable";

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
	if (typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function") {
		return "iterable";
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

function sentSymbols(value: object): [symbol, unknown][] {
	return SENT_SYMBOLS.filter((symbol) => symbol in value).map((symbol) => [
		symbol,
		(value as Record<symbol, unknown>)[symbol],
	]);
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
				: guardIterable(source as AsyncIterable<unknown>, session);
	session.wrappers.set(source, wrapper);
	return wrapper;
}

/**
 * A stream of `source`'s chunks, each walked, read only as its own reader
 * reads (no chunk is buffered ahead); its error, or a chunk's failed walk, becomes `onFailure`'s answer,
 * and cancelling it cancels `source`.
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
					chunk = { done: read.done, value: read.done ? undefined : walk(read.value, session) };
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

/**
 * An async iterable over what `source` yields, with `source`'s own enumerable
 * properties, walked. Each iterator it makes starts one of `source` (lazily,
 * as `source`'s would). It is registered as `source`'s wrapper before the
 * properties are walked, so a property leading back to `source` gets it.
 */
function guardIterable(source: AsyncIterable<unknown>, session: Session): AsyncIterable<unknown> {
	const wrapper = { [Symbol.asyncIterator]: () => guardIterator(source, session) };
	session.wrappers.set(source, wrapper);
	const properties = walk(Object.fromEntries(Object.entries(source)), session) as object;
	for (const [key, value] of Object.entries(properties)) put(wrapper, "object", key, value);
	for (const [symbol, value] of sentSymbols(source)) {
		if (symbol !== Symbol.asyncIterator) put(wrapper, "object", symbol, value);
	}
	return wrapper;
}

/**
 * Yields what `source` yields, each item walked, and returns what it returns;
 * a failure to start, step or stop becomes `onFailure`'s answer. Ending it
 * early (`return`, a `break` in `for await`) ends `source`'s iterator too.
 */
async function* guardIterator(
	source: AsyncIterable<unknown>,
	session: Session,
): AsyncGenerator<unknown, unknown> {
	const iterator = await attempt(() => source[Symbol.asyncIterator](), session);
	// Whether `iterator` is left suspended at an item, and so needs its `return` if this one ends.
	let open = false;
	try {
		for (;;) {
			open = false;
			const step = await attempt(async () => {
				const next = await iterator.next();
				return { done: next.done === true, value: walk(next.value, session) };
			}, session);
			if (step.done) return step.value;
			open = true;
			yield step.value;
		}
	} finally {
		if (open) await attempt(async () => iterator.return?.(), session);
	}
}

/** What `run` gives, awaited; its failure, thrown or rejected, becomes `onFailure`'s answer. */
async function attempt<T>(run: () => T | PromiseLike<T>, session: Session): Promise<T> {
	try {
		return await run();
	} catch (failure) {
		throw session.onFailure(failure);
	}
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
			return walk(await source, session);
		} catch (failure) {
			throw session.onFailure(failure);
		}
	})();
	guarded.catch(() => undefined);
	return guarded;
}

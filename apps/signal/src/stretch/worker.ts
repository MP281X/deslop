// Module worker that builds stretches and encodes ASTC-4x4 terrain sheets off the main thread (lab/light/stretch-worker.js).
// Fetches nothing itself: press.wasm bytes arrive with the first sheet job so no HTTP client enters the worker bundle.
import {
	Array,
	Cause,
	Clock,
	Duration,
	Effect,
	Layer,
	MutableRef,
	Number,
	Option,
	Predicate,
	Stream,
	Struct,
	pipe
} from 'effect'

import {WorkerKind, encodeStretchForWorker} from './spec.ts'
import type {StretchBuildResult, StretchWorkerRequest, StretchWorkerResponseEncoded} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {packMarks} from '#render/pack.ts'
import {isBlockLayer} from '#render/streams.ts'
import {forRange} from '#rules/math.ts'

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

class PressError {
	readonly _tag = 'PressError'
	readonly message: string
	constructor(options: {readonly message: string}) {
		this.message = options.message
	}
}

type PressExports = {
	readonly astc: (src: number, w: number, h: number, y0: number, y1: number, dst: number) => void
	readonly drop: (mark: number) => void
	readonly get: (bytes: number) => number
	readonly half: (src: number, w: number, h: number, dst: number) => void
	readonly mark: () => number
	readonly memory: WebAssembly.Memory
}

function isPressExports(exports: WebAssembly.Exports): exports is WebAssembly.Exports & PressExports {
	return (
		Predicate.isFunction(exports['astc']) &&
		Predicate.isFunction(exports['drop']) &&
		Predicate.isFunction(exports['get']) &&
		Predicate.isFunction(exports['half']) &&
		Predicate.isFunction(exports['mark']) &&
		exports['memory'] instanceof WebAssembly.Memory
	)
}

function readPressExports(exports: WebAssembly.Exports) {
	return isPressExports(exports) ? Option.some(exports) : Option.none<PressExports>()
}

function collectBuffers(result: StretchBuildResult) {
	const seen = Array.empty<ArrayBuffer>()
	function add(buf: ArrayBufferLike) {
		if (buf instanceof ArrayBuffer && !Array.contains(seen, buf)) seen[seen.length] = buf
	}
	for (const layer of result.body.layers) {
		if (isBlockLayer(layer)) {
			add(layer.instances.buffer)
			add(layer.chunks)
			Option.map(layer.poses, p => {
				add(p.buffer)
			})
			Option.map(layer.marks, m => {
				add(m.buffer)
			})
			Option.map(layer.indices, i => {
				add(i.buffer)
			})
		} else {
			add(layer.vertex instanceof ArrayBuffer ? layer.vertex : layer.vertex.buffer)
			Option.map(layer.index, idx => {
				add(idx instanceof ArrayBuffer ? idx : idx.buffer)
			})
		}
	}
	return seen
}

const cachedPress = MutableRef.make(Option.none<PressExports>())

const loadPress = Effect.fnUntraced(function* (wasmBytes: Option.Option<ArrayBuffer>) {
	const bytes = yield* pipe(
		wasmBytes,
		Effect.fromOption,
		Effect.mapError(() => new PressError({message: 'press.wasm bytes were not provided to the stretch worker'}))
	)
	const decoded = yield* pipe(
		readPressExports((yield* Effect.promise(() => WebAssembly.instantiate(bytes))).instance.exports),
		Effect.fromOption,
		Effect.mapError(() => new PressError({message: 'press.wasm exports did not match expected layout'}))
	)
	cachedPress.current = Option.some(decoded)
	return decoded
})

const handleWorkerMessage = Effect.fnUntraced(function* (request: StretchWorkerRequest) {
	const started = yield* nowMs
	if (request.kind === WorkerKind.Land && Predicate.hasProperty(request, 'recipe')) {
		const built = buildTestStretch(request.recipe)
		for (const layer of built.body.layers) {
			if (isBlockLayer(layer) && Option.isNone(layer.marks)) {
				layer.marks = Option.some(packMarks(layer))
			}
		}
		const elapsed = (yield* nowMs) - started
		const transfer = collectBuffers(built)
		const response: StretchWorkerResponseEncoded = {
			bad: undefined,
			id: request.id,
			kind: WorkerKind.Land,
			land: encodeStretchForWorker(built),
			ms: elapsed,
			sheet: undefined
		}
		postMessage(response, {transfer})
		return
	}
	if (!Predicate.hasProperty(request, 'name')) return

	const press = yield* Option.match(cachedPress.current, {
		onNone: () => loadPress(Option.fromUndefinedOr(request.wasmBytes)),
		onSome: Effect.succeed
	})

	const width = 2048
	const height = 2048
	const rgba = new Uint8Array(width * height * 4)
	const seed = MutableRef.make(request.name.length * 7919 + 13)
	forRange(0, width * height, idx => {
		// oxlint-disable-next-line eslint/no-bitwise -- Deterministic LCG texture fallback.
		const next = (Math.imul(seed.current, 1_664_525) + 1_013_904_223) >>> 0
		seed.current = next
		// oxlint-disable-next-line eslint/no-bitwise -- Extract 4-bit grain.
		const grain = (next >>> 28) - 8
		const base = idx * 4
		rgba[base] = 178 + grain
		rgba[Number.increment(base)] = 168 + grain
		rgba[base + 2] = 152 + grain
		rgba[base + 3] = 128
	})

	const top = press.mark()
	const ptr = MutableRef.make(press.get(width * height * 4))
	new Uint8Array(press.memory.buffer, ptr.current, width * height * 4).set(rgba)
	const mips = Array.empty<Uint8Array<ArrayBuffer>>()
	const widthRef = MutableRef.make(width)
	const heightRef = MutableRef.make(height)
	forRange(0, 9, level => {
		const dst = press.get(widthRef.current * heightRef.current)
		press.astc(ptr.current, widthRef.current, heightRef.current, 0, heightRef.current, dst)
		mips[mips.length] = Uint8Array.from(new Uint8Array(press.memory.buffer, dst, widthRef.current * heightRef.current))
		if (level < 8) {
			const nextPtr = press.get(widthRef.current * heightRef.current + 64)
			press.half(ptr.current, widthRef.current, heightRef.current, nextPtr)
			ptr.current = nextPtr
			// oxlint-disable-next-line eslint/no-bitwise -- Halve mip dimensions.
			widthRef.current >>= 1
			// oxlint-disable-next-line eslint/no-bitwise -- Halve mip dimensions.
			heightRef.current >>= 1
		}
	})
	press.drop(top)
	const elapsed = (yield* nowMs) - started
	const response: StretchWorkerResponseEncoded = {
		bad: undefined,
		id: request.id,
		kind: WorkerKind.Sheet,
		land: undefined,
		ms: elapsed,
		sheet: {h: height, mips, w: width}
	}
	postMessage(response, {transfer: Array.map(mips, Struct.get('buffer'))})
})

const runWorkerEvent = Effect.fnUntraced(function* (event: MessageEvent<StretchWorkerRequest>) {
	yield* handleWorkerMessage(event.data).pipe(
		Effect.tapCause(cause => Effect.logWarning('Stretch worker job failed', cause)),
		Effect.catchCause(cause =>
			Effect.sync(() => {
				const failed: StretchWorkerResponseEncoded = {
					bad: Cause.pretty(cause),
					id: event.data.id,
					kind: WorkerKind.Failed,
					land: undefined,
					ms: 0,
					sheet: undefined
				}
				postMessage(failed)
			})
		)
	)
})

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
pipe(
	Layer.effectDiscard(
		Stream.runForEach(Stream.fromEventListener<MessageEvent<StretchWorkerRequest>>(self, 'message'), runWorkerEvent)
	),
	Layer.launch,
	Effect.runFork
)

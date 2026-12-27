// Module worker that builds stretches and encodes ASTC-4x4 terrain sheets off the main thread (lab/light/stretch-worker.js).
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
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {StretchWorkerResponse, encodeStretchForWorker} from './spec.ts'
import type {StretchBuildResult, StretchWorkerRequest} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {packMarks} from '#render/pack.ts'
import {forRange} from '#rules/math.ts'

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

// Exports of press.wasm (compiled from press.c / lab/light/src/light.c).
class PressExports extends Schema.Class<PressExports, {readonly brand: unique symbol}>('signal/PressExports')({
	astc: Schema.declare(
		(value): value is (src: number, w: number, h: number, y0: number, y1: number, dst: number) => void =>
			Predicate.isFunction(value)
	),
	drop: Schema.declare((value): value is (mark: number) => void => Predicate.isFunction(value)),
	get: Schema.declare((value): value is (bytes: number) => number => Predicate.isFunction(value)),
	half: Schema.declare((value): value is (src: number, w: number, h: number, dst: number) => void =>
		Predicate.isFunction(value)
	),
	mark: Schema.declare((value): value is () => number => Predicate.isFunction(value)),
	memory: Schema.instanceOf(WebAssembly.Memory)
}) {}

function collectBuffers(result: StretchBuildResult) {
	const seen = Array.empty<ArrayBuffer>()
	function add(buf: ArrayBufferLike) {
		if (buf instanceof ArrayBuffer && !Array.contains(seen, buf)) seen[seen.length] = buf
	}
	for (const layer of result.body.layers) {
		if (layer.kind === 'block') {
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

const loadPress = Effect.fnUntraced(function* (wasmUrl: string) {
	const bytes = yield* fetchDecoded(
		HttpClientRequest.get(wasmUrl),
		response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer),
		'10 seconds'
	)
	const instantiated = yield* Effect.promise(() => WebAssembly.instantiate(bytes))
	const decoded = yield* Schema.decodeUnknownEffect(PressExports)(instantiated.instance.exports)
	cachedPress.current = Option.some(decoded)
	return decoded
})

const handleWorkerMessage = Effect.fnUntraced(function* (request: StretchWorkerRequest) {
	const started = yield* nowMs
	if (Predicate.isTagged(request, 'Land')) {
		const built = buildTestStretch(request.recipe)
		for (const layer of built.body.layers) {
			if (layer.kind === 'block' && Option.isNone(layer.marks)) {
				layer.marks = Option.some(packMarks(layer))
			}
		}
		const elapsed = (yield* nowMs) - started
		const transfer = collectBuffers(built)
		postMessage(
			StretchWorkerResponse.cases.LandResult.make({id: request.id, ms: elapsed, result: encodeStretchForWorker(built)}),
			{transfer}
		)
		return
	}

	const press = yield* Option.match(cachedPress.current, {
		onNone: () => loadPress(request.wasmUrl),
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
	postMessage(
		StretchWorkerResponse.cases.SheetResult.make({id: request.id, ms: elapsed, result: {h: height, mips, w: width}}),
		{transfer: Array.map(mips, Struct.get('buffer'))}
	)
})

const runWorkerEvent = Effect.fnUntraced(function* (event: MessageEvent<StretchWorkerRequest>) {
	yield* handleWorkerMessage(event.data).pipe(
		Effect.tapCause(cause => Effect.logWarning('Stretch worker job failed', cause)),
		Effect.catchCause(cause =>
			Effect.sync(() => {
				postMessage(StretchWorkerResponse.cases.Failed.make({bad: Cause.pretty(cause), id: event.data.id, ms: 0}))
			})
		)
	)
})

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
pipe(
	Layer.effectDiscard(
		Stream.runForEach(Stream.fromEventListener<MessageEvent<StretchWorkerRequest>>(self, 'message'), runWorkerEvent)
	),
	Layer.provide(FetchHttpClient.layer),
	Layer.launch,
	Effect.runFork
)

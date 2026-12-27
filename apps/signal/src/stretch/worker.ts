// Module worker that builds stretches and encodes ASTC-4x4 terrain sheets off the main thread (lab/light/stretch-worker.js).
// Fetches nothing itself: what it needs is sent to it, so no HTTP client enters the worker bundle.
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

import {PressError, openPress, paintLevels, putBytes} from './press.ts'
import type {Press} from './press.ts'
import {WorkerKind, encodeStretchForWorker} from './spec.ts'
import type {StretchBuildResult, StretchWorkerRequest, StretchWorkerResponseEncoded} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {Unpacker} from '#figure/unpack.ts'
import {packMarks} from '#render/pack.ts'
import {isBlockLayer} from '#render/streams.ts'
import {forRange} from '#rules/math.ts'

const NOTHING = {bad: undefined, figure: undefined, land: undefined, ms: 0, sheet: undefined} as const

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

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
		} else {
			add(layer.vertex instanceof ArrayBuffer ? layer.vertex : layer.vertex.buffer)
			Option.map(layer.index, idx => {
				add(idx instanceof ArrayBuffer ? idx : idx.buffer)
			})
		}
	}
	return seen
}

const opened = MutableRef.make(Option.none<Press>())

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
			...NOTHING,
			id: request.id,
			kind: WorkerKind.Land,
			land: encodeStretchForWorker(built),
			ms: elapsed
		}
		postMessage(response, {transfer})
		return
	}
	if (Predicate.hasProperty(request, 'wasmBytes')) {
		opened.current = Option.some(yield* openPress(request.wasmBytes))
		postMessage({...NOTHING, id: request.id, kind: WorkerKind.Press} satisfies StretchWorkerResponseEncoded)
		return
	}
	const press = yield* pipe(
		opened.current,
		Effect.fromOption,
		Effect.mapError(() => new PressError({message: 'The press was not sent before its first job'}))
	)
	if (Predicate.hasProperty(request, 'pack')) {
		const figure = new Unpacker(press, request.pack, new Uint8Array(request.bytes)).unpack()
		const done: StretchWorkerResponseEncoded = {
			...NOTHING,
			figure,
			id: request.id,
			kind: WorkerKind.Figure,
			ms: (yield* nowMs) - started
		}
		postMessage(done, {
			transfer: Array.map(
				[figure.flat, figure.index, figure.strokes, figure.verts, ...figure.art],
				Struct.get('buffer')
			)
		})
		return
	}
	if (!Predicate.hasProperty(request, 'name')) return

	const width = 2048
	const height = 2048
	const rgba = new Uint8Array(width * height * 4)
	const seed = MutableRef.make(request.name.length * 7919 + 13)
	forRange(0, width * height, idx => {
		const next = (seed.current * 1_664_525 + 1_013_904_223) % 4_294_967_296
		seed.current = next
		const grain = Math.floor(next / 268_435_456) - 8
		const base = idx * 4
		rgba[base] = 178 + grain
		rgba[Number.increment(base)] = 168 + grain
		rgba[base + 2] = 152 + grain
		rgba[base + 3] = 128
	})

	const top = press.mark()
	const mips = paintLevels(press, {at: putBytes(press, rgba), h: height, levels: 9, w: width})
	press.drop(top)
	const elapsed = (yield* nowMs) - started
	const response: StretchWorkerResponseEncoded = {
		...NOTHING,
		id: request.id,
		kind: WorkerKind.Sheet,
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
					...NOTHING,
					bad: Cause.pretty(cause),
					id: event.data.id,
					kind: WorkerKind.Failed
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

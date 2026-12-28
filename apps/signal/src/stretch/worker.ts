// Module worker that builds stretches and encodes ASTC-4x4 terrain sheets off the main thread (lab/light/stretch-worker.js).
// Fetches nothing itself: what it needs is sent to it, so no HTTP client enters the worker bundle.
import {
	Array,
	Cause,
	Clock,
	Duration,
	Effect,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Stream,
	Struct,
	pipe
} from 'effect'

import {MeetingGrounds} from './meet.ts'
import {PressError, openPress} from './press.ts'
import type {Press} from './press.ts'
import {WorkerKind, encodeStretchForWorker} from './spec.ts'
import type {StretchBuildResult, StretchWorkerRequest, StretchWorkerResponseEncoded} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {Unpacker} from '#figure/unpack.ts'
import {drawBlock} from '#render/pack.ts'
import type {BlockLayer, BlockModel} from '#render/pack.ts'
import {isBlockLayer} from '#render/streams.ts'
import type {TerrainLayer} from '#render/streams.ts'

const NOTHING = {bad: undefined, figure: undefined, land: undefined, ms: 0} as const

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
			Option.map(layer.drawing, drawing => {
				for (const list of [
					drawing.marks,
					drawing.regions.big,
					drawing.regions.least,
					drawing.regions.less,
					drawing.regions.meta,
					drawing.regions.rays,
					drawing.regions.strokes,
					drawing.regions.tiny,
					drawing.regions.tiny2,
					drawing.ink.lines.rows,
					drawing.ink.stones.rows,
					drawing.ink.tufts.rows,
					drawing.ink.wash.rows
				]) {
					add(list.buffer)
				}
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

function bytesOf(source: ArrayBuffer | ArrayBufferView) {
	return source instanceof ArrayBuffer
		? new Uint8Array(source)
		: new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
}

// What a layer needs before it is sent to the device: how its blocks are drawn, or how its grounds meet.
function readied(layer: BlockLayer | TerrainLayer, models: readonly BlockModel[]) {
	if (isBlockLayer(layer)) return {...layer, drawing: Option.some(drawBlock(layer, models))}
	if (layer.kind !== 'land') return layer
	const vertex = bytesOf(layer.vertex)
	const land = new MeetingGrounds(
		vertex,
		Option.match(layer.index, {
			onNone: () => Uint32Array.from(Array.makeBy(vertex.byteLength / 32, Function.identity)),
			onSome: index => new Uint32Array(Uint8Array.from(bytesOf(index)).buffer)
		})
	).meet()
	return {...layer, index: Option.some(land.index), vertex: land.vertex}
}

const opened = MutableRef.make(Option.none<Press>())

const handleWorkerMessage = Effect.fnUntraced(function* (request: StretchWorkerRequest) {
	const started = yield* nowMs
	if (request.kind === WorkerKind.Land && Predicate.hasProperty(request, 'recipe')) {
		const raised = buildTestStretch(request.recipe)
		const built = {
			...raised,
			body: {...raised.body, layers: Array.map(raised.body.layers, layer => readied(layer, raised.models))}
		} satisfies StretchBuildResult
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
	if (!Predicate.hasProperty(request, 'pack')) return
	const figure = new Unpacker(press, request.pack, new Uint8Array(request.bytes)).unpack()
	const done: StretchWorkerResponseEncoded = {
		...NOTHING,
		figure,
		id: request.id,
		kind: WorkerKind.Figure,
		ms: (yield* nowMs) - started
	}
	postMessage(done, {
		transfer: Array.map([figure.flat, figure.index, figure.strokes, figure.verts, ...figure.art], Struct.get('buffer'))
	})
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

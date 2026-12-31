// Fetches nothing itself: what it needs is sent to it, so no HTTP client enters the worker bundle.
import {Array, Cause, Effect, Layer, MutableRef, Option, Predicate, Stream, Struct, pipe} from 'effect'

import {PressError, openPress} from './press.ts'
import type {Press} from './press.ts'
import {serving} from './serving.ts'
import {WorkerKind} from './spec.ts'
import type {StretchWorkerRequest, StretchWorkerResponseEncoded} from './spec.ts'

import {carving} from '#figure/carving.ts'
import {Unpacker} from '#figure/unpack.ts'

const NOTHING = {bad: undefined, figure: undefined} as const

const opened = MutableRef.make(Option.none<Press>())

const handleWorkerMessage = Effect.fnUntraced(function* (request: StretchWorkerRequest) {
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
	const figure = Array.isReadonlyArrayEmpty(request.pack.cuts)
		? carving(press, request.pack, request.bytes, {astc: request.astc})
		: new Unpacker(press, request.pack, new Uint8Array(request.bytes)).unpack(request)
	const done: StretchWorkerResponseEncoded = {...NOTHING, figure, id: request.id, kind: WorkerKind.Figure}
	postMessage(done, {
		transfer: Array.map([figure.flat, figure.index, figure.strokes, figure.verts, ...figure.art], Struct.get('buffer'))
	})
})

const runWorkerEvent = Effect.fnUntraced(function* (request: StretchWorkerRequest) {
	yield* handleWorkerMessage(request).pipe(
		Effect.tapCause(cause => Effect.logWarning('Figure worker job failed', cause)),
		Effect.catchCause(cause =>
			Effect.sync(() => {
				const failed: StretchWorkerResponseEncoded = {
					...NOTHING,
					bad: Cause.pretty(cause),
					id: request.id,
					kind: WorkerKind.Failed
				}
				postMessage(failed)
			})
		)
	)
})

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
pipe(
	serving(Stream.fromEventListener<MessageEvent<StretchWorkerRequest>>(self, 'message'), runWorkerEvent),
	Layer.launch,
	Effect.runFork
)

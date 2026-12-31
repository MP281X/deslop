// Fetch the lagoon and unpack figure textures off the main thread.
import {
	Array,
	Deferred,
	Duration,
	Effect,
	MutableHashMap,
	MutableRef,
	Option,
	Predicate,
	Schedule,
	Semaphore,
	Stream
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import pressWasmUrl from './press.wasm?url'
import {SIGNS, StoodStill, standsStill, tellTrouble} from './signs.ts'
import {WorkerKind} from './spec.ts'
import type {StretchWorkerRequest, StretchWorkerResponseEncoded} from './spec.ts'

import type {FigurePack} from '#figure/packs.ts'
import type {FigureMesh} from '#figure/unpack.ts'

// Seconds a download may bring nothing before it is asked for anew.
const SILENT = 5
// Seconds a worker may take for one job before another gets it: the longest took a Mac 1.6.
const JOB = 10
// Downloads and workers that failed and have not come yet.
const LATE = MutableRef.make(0)

export class StretchError {
	readonly _tag = 'StretchError'
	readonly cause: unknown
	readonly message: string
	constructor(options: {readonly cause: unknown; readonly message: string}) {
		this.cause = options.cause
		this.message = options.message
	}
}

// Runs until it has come. The cover says so meanwhile, unless it comes the first time.
const insist = Effect.fnUntraced(function* <A, E, R>(
	what: string,
	work: Effect.Effect<A, E, R>,
	again: (work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
) {
	const late = MutableRef.make(false)
	return yield* work.pipe(
		Effect.tapError(() =>
			Effect.sync(() => {
				MutableRef.increment(SIGNS)
				if (!late.current) MutableRef.increment(LATE)
				late.current = true
				tellTrouble(what)
			})
		),
		again,
		Effect.ensuring(
			Effect.sync(() => {
				if (!late.current) return
				MutableRef.decrement(LATE)
				if (LATE.current === 0) tellTrouble('back')
			})
		)
	)
})

export type WorkerBackend = {
	readonly destroy: () => void
	readonly download: (url: string) => Effect.Effect<ArrayBuffer, StretchError>
	readonly unpackFigure: (pack: FigurePack) => Effect.Effect<FigureMesh, StretchError>
}

const readCounted = Effect.fnUntraced(function* (
	response: HttpClientResponse.HttpClientResponse,
	signs: MutableRef.MutableRef<number>
) {
	const ok = yield* HttpClientResponse.filterStatusOk(response)
	const parts = Array.empty<Uint8Array<ArrayBuffer>>()
	yield* Stream.runForEach(ok.stream, bytes =>
		Effect.sync(() => {
			parts[parts.length] = new Uint8Array(bytes)
			MutableRef.increment(signs)
			MutableRef.increment(SIGNS)
		})
	)
	return yield* Effect.promise(() => new Blob(parts).arrayBuffer())
})

// A file this page was built with. A line that breaks or brings nothing is tried until it is back; a server that no longer has the file fails it.
const fetchBytes = Effect.fnUntraced(function* (url: string) {
	const signs = MutableRef.make(0)
	return yield* Effect.mapError(
		insist(
			'line',
			Effect.raceFirst(
				fetchDecoded(
					HttpClientRequest.get(new URL(url, location.href)),
					response => readCounted(response, signs),
					'5 minutes'
				),
				standsStill(url, signs, SILENT)
			),
			// For about an hour of being looked at.
			Effect.retry({
				schedule: Schedule.min([Schedule.exponential('500 millis'), Schedule.spaced('4 seconds')]),
				times: 900,
				while: cause => cause instanceof StoodStill || HttpClient.isTransientError(cause)
			})
		),
		cause => new StretchError({cause, message: `Download failed: ${url}`})
	)
})

export const loadParcel = Effect.fn('Stretch.loadParcel')(function* (url: string) {
	const bytes = yield* fetchBytes(url)
	return yield* Effect.tryPromise({
		catch: cause => new StretchError({cause, message: 'Invalid land file'}),
		try: () => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	})
})

export const createWorkerBackend = Effect.fnUntraced(function* (compressed: Effect.Effect<boolean>) {
	const services = yield* Effect.context<HttpClient.HttpClient>()
	// A worker that crashed or stopped answering fails its job, and another takes the next one.

	const open = MutableHashMap.empty<number, Deferred.Deferred<StretchWorkerResponseEncoded, StretchError>>()
	const nextId = MutableRef.make(0)
	const failures = MutableRef.make(0)
	const current = MutableRef.make(Option.none<Worker>())
	function stop(message: string) {
		Option.map(current.current, worker => {
			worker.terminate()
		})
		current.current = Option.none()
		MutableRef.increment(failures)
		MutableRef.increment(SIGNS)
		for (const deferred of MutableHashMap.values(open)) {
			Deferred.doneUnsafe(deferred, Effect.fail(new StretchError({cause: message, message})))
		}
		MutableHashMap.clear(open)
	}
	function running() {
		return Option.getOrElse(current.current, () => {
			const worker = new Worker(new URL('worker.ts', import.meta.url), {type: 'module'})
			worker.addEventListener('message', (event: MessageEvent<StretchWorkerResponseEncoded>) => {
				MutableRef.increment(SIGNS)
				const deferred = Option.getOrUndefined(MutableHashMap.get(open, event.data.id))
				MutableHashMap.remove(open, event.data.id)
				if (Predicate.isNotUndefined(deferred)) {
					Deferred.doneUnsafe(
						deferred,
						event.data.kind === WorkerKind.Failed
							? Effect.fail(new StretchError({cause: event.data.bad, message: 'Figure worker failed'}))
							: Effect.succeed(event.data)
					)
				}
			})
			for (const name of ['error', 'messageerror'] as const) {
				worker.addEventListener(name, () => {
					stop('Figure worker crashed')
				})
			}
			current.current = Option.some(worker)
			return worker
		})
	}
	running()
	const semaphore = Semaphore.makeUnsafe(1)
	const pressWorker = {
		destroy() {
			Option.map(current.current, worker => {
				worker.terminate()
			})
		},
		send(makeRequest: (id: number) => StretchWorkerRequest, transfer: readonly Transferable[] = Array.empty()) {
			return semaphore.withPermits(1)(
				Effect.gen(function* () {
					MutableRef.increment(nextId)
					const deferred = yield* Deferred.make<StretchWorkerResponseEncoded, StretchError>()
					MutableHashMap.set(open, nextId.current, deferred)
					running().postMessage(makeRequest(nextId.current), {transfer: [...transfer]})
					// A phone that needs longer gets twice as long the next time.
					return yield* Effect.raceFirst(
						Deferred.await(deferred),
						Effect.mapError(standsStill('Figure worker', nextId, JOB * 2 ** failures.current), cause => {
							stop(cause.message)
							return new StretchError({cause, message: 'Figure worker stood still'})
						})
					)
				})
			)
		}
	}
	const pressing = Semaphore.makeUnsafe(1)
	// Another worker needs its own press.
	const [openedPress, forgetPress] = yield* Effect.cachedInvalidateWithTTL(
		fetchBytes(pressWasmUrl).pipe(
			Effect.flatMap(wasmBytes => pressWorker.send(id => ({id, kind: WorkerKind.Press, wasmBytes}), [wasmBytes])),
			Effect.provide(services)
		),
		Duration.infinity
	)
	const pressed = Effect.tapError(openedPress, () => forgetPress)

	return {
		destroy() {
			pressWorker.destroy()
		},
		download: url => Effect.provide(fetchBytes(url), services),
		unpackFigure(pack) {
			return Effect.gen(function* () {
				const [bytes, astc] = yield* Effect.all(
					[
						Effect.provide(
							Array.isReadonlyArrayEmpty(pack.cuts) ? loadParcel(pack.url) : fetchBytes(pack.url),
							services
						),
						compressed,
						pressed
					],
					{concurrency: 3}
				)
				// One figure at a time from the press on, or the next one would meet a new worker without its press.
				const response = yield* pressing.withPermits(1)(
					Effect.andThen(
						pressed,
						Effect.tapError(
							pressWorker.send(id => ({astc, bytes, id, kind: WorkerKind.Figure, pack}), [bytes]),
							() => forgetPress
						)
					)
				)
				if (Predicate.isNotUndefined(response.figure)) return response.figure
				return yield* Effect.fail(new StretchError({cause: response.bad, message: 'Figure unpacking failed'}))
			}).pipe(job => insist('server', job, Effect.retry({times: 2, while: cause => cause instanceof StretchError})))
		}
	} satisfies WorkerBackend
})

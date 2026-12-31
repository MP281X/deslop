// Fetch the lagoon and unpack figure textures off the main thread.
import {Array, Deferred, Effect, MutableRef, Number, Option, Schedule, Semaphore, Stream} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import pressWasmUrl from './press.wasm?url'
import {SIGNS, StoodStill, standsStill, tellTrouble} from './signs.ts'
import type {FigureWork} from './worker.ts'
import {hire} from './workers.ts'
import type {Hired} from './workers.ts'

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
	const press = yield* Effect.cached(Effect.provide(fetchBytes(pressWasmUrl), services))
	const failures = MutableRef.make(0)
	const standing = MutableRef.make(Option.none<{readonly at: Hired<FigureWork>; pressed: boolean}>())
	const job = MutableRef.make(Option.none<Deferred.Deferred<FigureMesh, StretchError>>())

	// A worker that failed fails its job, and another takes the next one.
	function fails(reason: string) {
		standing.current = Option.none()
		MutableRef.increment(failures)
		MutableRef.increment(SIGNS)
		Option.map(job.current, owed =>
			Deferred.doneUnsafe(
				owed,
				Effect.fail(new StretchError({cause: reason, message: `Figure worker failed: ${reason}`}))
			)
		)
	}
	function working() {
		return Option.getOrElse(standing.current, () => {
			const made = {
				at: hire<FigureWork>(new Worker(new URL('worker.ts', import.meta.url), {type: 'module'}), {
					answers: mesh => {
						MutableRef.increment(SIGNS)
						Option.map(job.current, owed => Deferred.doneUnsafe(owed, Effect.succeed(mesh)))
					},
					fails
				}),
				pressed: false
			}
			standing.current = Option.some(made)
			return made
		})
	}
	// Each worker needs a press of its own before its first figure.
	const pressed = Effect.map(press, wasm => {
		const worker = working()
		if (!worker.pressed) worker.at.send(wasm, [])
		worker.pressed = true
		return worker.at
	})
	working()
	yield* pressed.pipe(Effect.ignore({log: 'Debug', message: 'The figures have no press yet'}), Effect.forkScoped)

	const figured = Effect.fnUntraced(function* (figure: Exclude<FigureWork['message'], ArrayBuffer>) {
		const owed = Deferred.makeUnsafe<FigureMesh, StretchError>()
		const worker = yield* pressed
		job.current = Option.some(owed)
		worker.send(figure, [figure.bytes])
		// A phone that needs longer gets twice as long the next time, up to eight times.
		const overdue = Effect.mapError(
			standsStill('Figure worker', MutableRef.make(0), JOB * 2 ** Number.min(failures.current, 3)),
			cause => {
				worker.terminate()
				fails(cause.message)
				return new StretchError({cause, message: 'Figure worker stood still'})
			}
		)
		return yield* Effect.raceFirst(Deferred.await(owed), overdue)
	})
	const inTurn = Semaphore.makeUnsafe(1)
	const unpack = Effect.fnUntraced(function* (pack: FigurePack) {
		const [bytes, astc] = yield* Effect.all(
			[
				Effect.provide(Array.isReadonlyArrayEmpty(pack.cuts) ? loadParcel(pack.url) : fetchBytes(pack.url), services),
				compressed,
				press
			],
			{concurrency: 3}
		)
		return yield* inTurn.withPermit(figured({astc, bytes, pack}))
	})
	return {
		destroy() {
			Option.map(standing.current, worker => {
				worker.at.terminate()
			})
		},
		download: url => Effect.provide(fetchBytes(url), services),
		unpackFigure: pack =>
			insist('server', unpack(pack), Effect.retry({times: 2, while: cause => cause instanceof StretchError}))
	} satisfies WorkerBackend
})

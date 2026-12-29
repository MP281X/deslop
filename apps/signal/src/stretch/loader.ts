// Stretch window scheduler and incremental GPU uploader (lab/light/stretch.js).
import {
	Array,
	Deferred,
	Duration,
	Effect,
	Fiber,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	Schedule,
	Semaphore,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import pressWasmUrl from './press.wasm?url'
import {SIGNS, StoodStill, standsStill, tellTrouble} from './signs.ts'
import {AHEAD_STRETCHES, PIECE_BYTES, WorkerKind, decodeStretchFromWorker} from './spec.ts'
import type {
	StretchBuildResult,
	StretchExtra,
	StretchSpec,
	StretchUploadTarget,
	StretchWorkerRequest,
	StretchWorkerResponseEncoded
} from './spec.ts'

import type {FigurePack} from '#figure/packs.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import type {BlockModel} from '#render/pack.ts'
import {forRange} from '#rules/math.ts'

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

export type StretchEntry = {
	extra: Option.Option<StretchExtra>
	failed: boolean
	is: string
	readonly spec: StretchSpec
	turn: number
}

type UploadJob = {
	readonly end: Option.Option<() => void>
	readonly key: Option.Option<string>
	readonly more: boolean
	readonly run: () => boolean
}

export type StretchBackend = {
	readonly buildStretch: (spec: StretchSpec) => Effect.Effect<readonly [StretchBuildResult, number], StretchError>
	readonly destroy: () => void
}

export type StretchLoaderOptions = {
	readonly ahead?: number
	readonly backend: StretchBackend
	readonly list: readonly StretchSpec[]
	readonly onPart?: (id: string, workMs: number) => void
	readonly target: StretchUploadTarget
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

// A job whose worker failed goes to the next one.
function redo<A, R>(job: Effect.Effect<A, StretchError, R>) {
	return insist('server', job, Effect.retry({times: 2, while: cause => cause instanceof StretchError}))
}

// A worker that crashed or stopped answering fails its job, and another takes the next one.
function makeSerialWorker() {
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
				const deferred = MutableHashMap.get(open, event.data.id)
				MutableHashMap.remove(open, event.data.id)
				Option.map(deferred, target => {
					Deferred.doneUnsafe(
						target,
						event.data.kind === WorkerKind.Failed
							? Effect.fail(new StretchError({cause: event.data.bad, message: 'Stretch worker failed'}))
							: Effect.succeed(event.data)
					)
				})
			})
			worker.addEventListener('error', () => {
				stop('Stretch worker crashed')
			})
			current.current = Option.some(worker)
			return worker
		})
	}
	running()
	const semaphore = Semaphore.makeUnsafe(1)
	return {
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
					const request = makeRequest(nextId.current)
					running().postMessage(request, {transfer: [...transfer]})
					// A phone that needs longer gets twice as long the next time.
					return yield* pipe(
						Deferred.await(deferred),
						Effect.raceFirst(
							Effect.mapError(standsStill('Stretch worker', nextId, JOB * 2 ** failures.current), cause => {
								stop(cause.message)
								return new StretchError({cause, message: 'Stretch worker stood still'})
							})
						),
						Effect.onInterrupt(() =>
							Effect.sync(() => {
								// Only this request owns the worker until we release the permit.
								if (request.kind !== WorkerKind.Land || !MutableHashMap.has(open, request.id)) return
								MutableHashMap.remove(open, request.id)
								Option.getOrUndefined(current.current)?.terminate()
								current.current = Option.none()
							})
						)
					)
				})
			)
		}
	}
}

export type WorkerBackend = StretchBackend & {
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

export const loadImage = Effect.fn('Stretch.loadImage')(function* (url: string) {
	const bytes = yield* fetchBytes(url)
	return yield* Effect.tryPromise({
		catch: cause => new StretchError({cause, message: 'Country painting unavailable'}),
		try: () => createImageBitmap(new Blob([bytes]))
	})
})

export const loadParcel = Effect.fn('Stretch.loadParcel')(function* (url: string) {
	const bytes = yield* fetchBytes(url)
	return yield* Effect.tryPromise({
		catch: cause => new StretchError({cause, message: 'Invalid land file'}),
		try: () => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	})
})

export const createWorkerBackend = Effect.fnUntraced(function* (
	models: readonly BlockModel[],
	compressed: Effect.Effect<boolean>
) {
	const services = yield* Effect.context<HttpClient.HttpClient>()
	const landWorker = makeSerialWorker()
	const pressWorker = makeSerialWorker()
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
		buildStretch(spec) {
			return pipe(
				loadParcel(spec.builder),
				Effect.provide(services),
				Effect.flatMap(bytes =>
					landWorker.send(
						id => ({bytes, country: spec.recipe['country'] === 1, id, kind: WorkerKind.Land, models}),
						[bytes]
					)
				),
				Effect.flatMap(response =>
					response.kind === WorkerKind.Land && Predicate.isNotUndefined(response.land)
						? Effect.succeed(Tuple.make(decodeStretchFromWorker(response.land), response.ms))
						: Effect.fail(new StretchError({cause: response.bad, message: 'Land build failed'}))
				),
				redo
			)
		},
		destroy() {
			landWorker.destroy()
			pressWorker.destroy()
		},
		download: url => Effect.provide(fetchBytes(url), services),
		unpackFigure(pack) {
			return Effect.gen(function* () {
				const [bytes, astc] = yield* Effect.all([Effect.provide(fetchBytes(pack.url), services), compressed, pressed], {
					concurrency: 3
				})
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
			}).pipe(redo)
		}
	} satisfies WorkerBackend
})

export class StretchLoader {
	readonly far: Option.Option<StretchEntry>
	readonly onPart: Option.Option<(id: string, workMs: number) => void>

	private readonly ahead: number
	private readonly backend: StretchBackend
	private hereIndex = -1
	private prepared = Option.none<{
		readonly cancel: Deferred.Deferred<void>
		readonly id: string
		readonly job: ReturnType<StretchBackend['buildStretch']>
	}>()
	private queue: readonly UploadJob[] = Array.empty()
	private readonly state = MutableHashMap.empty<string, StretchEntry>()
	private readonly target: StretchUploadTarget
	readonly town: Option.Option<StretchEntry>
	private readonly way: readonly StretchEntry[]

	constructor(options: StretchLoaderOptions) {
		this.ahead = options.ahead ?? AHEAD_STRETCHES
		this.backend = options.backend
		this.onPart = Option.fromUndefinedOr(options.onPart)
		this.target = options.target
		const entries = Array.map(options.list, spec => {
			const entry: StretchEntry = {extra: Option.none(), failed: false, is: 'away', spec, turn: 0}
			MutableHashMap.set(this.state, spec.id, entry)
			return entry
		})
		this.far = Array.findFirst(entries, entry => entry.spec.id === 'far')
		this.town = Array.findFirst(entries, entry => entry.spec.id === 'lisbon')
		this.way = Array.filter(entries, entry => entry.spec.id !== 'far' && entry.spec.id !== 'lisbon')
	}

	private indexAt(metres: number) {
		return pipe(
			this.way,
			Array.findFirstIndex(entry => metres < entry.spec.to),
			Option.getOrElse(() => Number.max(0, Number.decrement(this.way.length)))
		)
	}

	ready(metres: number) {
		const townReady = Option.match(this.town, {
			onNone: Function.constTrue,
			onSome: town => Option.contains(this.status(town.spec.id), 'here')
		})
		const ready =
			metres < 104.5
				? townReady
				: Option.contains(this.status('far'), 'here') &&
					Option.exists(this.here(), where => Option.contains(this.status(where.id), 'here'))
		this.upload(ready ? 1 : 24)
		return ready
	}

	private upload(count: number) {
		forRange(0, count, () => {
			this.stepUpload()
		})
	}

	stepUpload() {
		const job = this.queue[0]
		if (Predicate.isUndefined(job)) return false
		MutableRef.increment(SIGNS)
		const done = job.run()
		if (!job.more || done) {
			this.queue = Array.filter(this.queue, item => item !== job)
			Option.map(job.end, fn => {
				fn()
			})
		}
		return true
	}

	private setEntry(id: string, update: (entry: StretchEntry) => StretchEntry) {
		pipe(
			this.state,
			MutableHashMap.get(id),
			Option.map(entry => {
				MutableHashMap.set(this.state, id, update(entry))
			})
		)
	}

	private isTurn(id: string, mine: number) {
		return pipe(
			this.state,
			MutableHashMap.get(id),
			Option.exists(entry => entry.turn === mine)
		)
	}

	private setTurnState(id: string, mine: number, nextState: string) {
		if (this.isTurn(id, mine)) this.setEntry(id, entry => ({...entry, failed: nextState === 'away', is: nextState}))
	}

	// A sweep knows its next jump. Unpack just that landing in the worker while
	// the current scene runs. Only plan() may claim a GPU slot or change the view.
	prepare(metres: number) {
		return Effect.gen({self: this}, function* () {
			const entry = metres < 104.5 ? Option.getOrUndefined(this.town) : this.way[this.indexAt(metres)]
			if (Predicate.isUndefined(entry) || !Option.contains(this.status(entry.spec.id), 'away')) return
			this.forgetPrepared()
			const cancel = yield* Deferred.make<void>()
			const job = yield* Effect.cached(this.backend.buildStretch(entry.spec))
			this.prepared = Option.some({cancel, id: entry.spec.id, job})
			yield* pipe(
				job,
				Effect.raceFirst(Deferred.await(cancel)),
				Effect.ignore({log: 'Warn', message: 'Next benchmark stretch failed to prepare'})
			)
		})
	}

	forgetPrepared() {
		Option.map(this.prepared, next => Deferred.doneUnsafe(next.cancel, Effect.void))
		this.prepared = Option.none()
	}

	private build(spec: StretchSpec) {
		const next = Option.getOrUndefined(this.prepared)
		if (next?.id !== spec.id) return this.backend.buildStretch(spec)
		this.prepared = Option.none()
		return next.job
	}

	private bringId(id: string) {
		return pipe(
			this.state,
			MutableHashMap.get(id),
			Option.match({
				onNone: () => Effect.void,
				onSome: initial => {
					if (initial.is !== 'away') return Effect.void
					const mine = Number.increment(initial.turn)
					const build = this.build(initial.spec)
					this.setEntry(id, entry => ({...entry, is: 'coming', turn: mine}))
					return Effect.tapError(
						Effect.gen({self: this}, function* () {
							const [built, ms] = yield* build
							if (!this.isTurn(id, mine)) return
							this.setEntry(id, entry => ({...entry, extra: Option.some(built.extra), is: 'loading'}))
							Option.map(this.onPart, report => {
								report(id, ms)
							})
							if (this.target.init(id, built.body) < 0) {
								return yield* Effect.fail(
									new StretchError({cause: id, message: 'Stretch does not fit its device slot'})
								)
							}
							const finished = yield* Deferred.make<void>()
							this.queue = [
								...this.queue,
								{
									end: Option.some(() => {
										Deferred.doneUnsafe(finished, Effect.void)
									}),
									key: Option.some(id),
									more: true,
									run: () => this.target.next(id, PIECE_BYTES)
								}
							]
							yield* Deferred.await(finished)
							this.setTurnState(id, mine, 'here')
						}),
						() =>
							Effect.andThen(
								// Immediately retry one missed download. A sustained outage should not start a request every frame.
								initial.failed ? Effect.sleep('500 millis') : Effect.void,
								Effect.sync(() => {
									if (!this.isTurn(id, mine)) return
									this.setTurnState(id, mine, 'away')
									this.hereIndex = -1
								})
							)
					)
				}
			})
		)
	}

	private leaveId(id: string) {
		pipe(
			this.state,
			MutableHashMap.get(id),
			Option.map(entry => {
				if (entry.is === 'away') return
				const was: string = entry.is
				this.setEntry(id, current => ({
					...current,
					extra: Option.none(),
					is: 'away',
					turn: Number.increment(current.turn)
				}))
				for (const job of this.queue) if (Option.contains(job.key, id)) Option.map(job.end, end => end())
				this.queue = Array.filter(this.queue, queued => !Option.contains(queued.key, id))
				if (was === 'loading' || was === 'here') this.target.drop(id)
			})
		)
	}

	clear() {
		this.forgetPrepared()
		this.hereIndex = -1
		for (const id of MutableHashMap.keys(this.state)) this.leaveId(id)
	}

	plan(metres: number) {
		if (Array.isReadonlyArrayEmpty(this.way)) return Array.empty<Effect.Effect<void, StretchError>>()
		const index = this.indexAt(metres)
		if (index === this.hereIndex) return Array.empty<Effect.Effect<void, StretchError>>()
		this.hereIndex = index
		const wantsTown = index <= 1
		// Drop behind/out-of-window first (including Lisbon once passed) so a GPU slot is free before bringing new stretches.
		Option.map(this.town, town => {
			if (!wantsTown) this.leaveId(town.spec.id)
		})
		forRange(0, this.way.length, k => {
			const entry = this.way[k]
			if (
				Predicate.isNotUndefined(entry) &&
				!Number.between(k, {maximum: index + this.ahead, minimum: Number.decrement(index)})
			) {
				this.leaveId(entry.spec.id)
			}
		})
		const townTask = Option.match(this.town, {
			onNone: () => Array.empty<Effect.Effect<void, StretchError>>(),
			onSome: town =>
				wantsTown && Option.contains(this.status(town.spec.id), 'away') ? [this.bringId(town.spec.id)] : []
		})
		const starts = Array.filterMap([index, Number.increment(index), Number.decrement(index), index + 2], k => {
			const wayEntry = this.way[k]
			if (
				Predicate.isUndefined(wayEntry) ||
				!Number.between(k, {maximum: index + this.ahead, minimum: 0}) ||
				!pipe(
					this.state,
					MutableHashMap.get(wayEntry.spec.id),
					Option.exists(item => item.is === 'away')
				)
			) {
				return Result.failVoid
			}
			return Result.succeed(this.bringId(wayEntry.spec.id))
		})
		const farTask = Option.isSome(this.far) && Option.contains(this.status('far'), 'away') ? [this.bringId('far')] : []
		return [...townTask, ...farTask, ...starts]
	}

	first(metres = 0) {
		return Effect.gen({self: this}, function* () {
			const initial = Option.match(this.town, {
				onNone: () => {
					const firstStretch = this.way[this.indexAt(metres)]
					return [
						...Option.match(this.far, {onNone: () => [], onSome: far => [this.bringId(far.spec.id)]}),
						...(Predicate.isNotUndefined(firstStretch) ? [this.bringId(firstStretch.spec.id)] : [])
					]
				},
				onSome: town => [this.bringId(town.spec.id)]
			})
			const active = MutableRef.make(true)
			const fiber = yield* Effect.forkChild(
				Effect.whileLoop({
					body: () =>
						Effect.andThen(
							Effect.sync(() => {
								this.upload(24)
							}),
							Effect.sleep('1 millis')
						),
					step: Function.constUndefined,
					while: () => active.current
				})
			)
			yield* Effect.ensuring(
				Effect.all(initial, {concurrency: 'unbounded', discard: true}),
				Effect.andThen(
					Effect.sync(() => {
						active.current = false
					}),
					Fiber.interrupt(fiber)
				)
			)
		})
	}

	busy() {
		return this.queue.length
	}

	stretchAt(metres: number) {
		return metres < 104.5 ? 'lisbon' : (this.way[this.indexAt(metres)]?.spec.id ?? '')
	}

	here() {
		return Option.fromNullishOr(this.way[this.hereIndex]?.spec)
	}

	extra(id: string) {
		return pipe(
			this.state,
			MutableHashMap.get(id),
			Option.flatMap(entry => entry.extra)
		)
	}

	status(id: string) {
		return pipe(
			this.state,
			MutableHashMap.get(id),
			Option.map(entry => entry.is)
		)
	}

	destroy() {
		this.backend.destroy()
	}
}

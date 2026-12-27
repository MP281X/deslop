// Stretch window scheduler and incremental GPU uploader (lab/light/stretch.js).
import {
	Array,
	Deferred,
	Effect,
	Fiber,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	Semaphore,
	Tuple,
	pipe
} from 'effect'

import {HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {fetchDecoded, retryRead} from '@deslop/runtime/shared/fetch'

import pressWasmUrl from './press.wasm?url'
import {AHEAD_STRETCHES, PIECE_BYTES, WorkerKind, decodeStretchFromWorker} from './spec.ts'
import type {
	SheetMipResult,
	StretchBuildResult,
	StretchExtra,
	StretchSpec,
	StretchUploadTarget,
	StretchWorkerRequest,
	StretchWorkerResponseEncoded
} from './spec.ts'

import type {FigurePack} from '#figure/packs.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import {forRange} from '#rules/math.ts'

export class StretchError {
	readonly _tag = 'StretchError'
	readonly cause: unknown
	readonly message: string
	constructor(options: {readonly cause: unknown; readonly message: string}) {
		this.cause = options.cause
		this.message = options.message
	}
}

export type StretchEntry = {extra: Option.Option<StretchExtra>; is: string; readonly spec: StretchSpec; turn: number}

type UploadJob = {
	readonly end: Option.Option<() => void>
	readonly key: Option.Option<string>
	readonly more: boolean
	readonly run: () => boolean
}

export type StretchStats = {late: number; readonly log: (readonly [string, number])[]; worst: number}

export type StretchBackend = {
	readonly buildStretch: (spec: StretchSpec) => Effect.Effect<readonly [StretchBuildResult, number], StretchError>
	readonly destroy: () => void
	readonly paintSheet: (name: string) => Effect.Effect<readonly [SheetMipResult, number], StretchError>
}

export type StretchLoaderOptions = {
	readonly ahead?: number
	readonly backend: StretchBackend
	readonly list: readonly StretchSpec[]
	readonly nowMs?: () => number
	readonly onPart?: (name: string, workMs: number) => void
	readonly target: StretchUploadTarget
}

function makeSerialWorker() {
	const worker = new Worker(new URL('worker.ts', import.meta.url), {type: 'module'})
	const open = MutableHashMap.empty<number, Deferred.Deferred<StretchWorkerResponseEncoded, StretchError>>()
	const nextId = MutableRef.make(0)
	worker.addEventListener('message', (event: MessageEvent<StretchWorkerResponseEncoded>) => {
		const deferred = MutableHashMap.get(open, event.data.id)
		MutableHashMap.remove(open, event.data.id)
		Option.map(deferred, target => {
			if (event.data.kind === WorkerKind.Failed) {
				Deferred.doneUnsafe(
					target,
					Effect.fail(new StretchError({cause: event.data.bad, message: 'Stretch worker failed'}))
				)
			} else {
				Deferred.doneUnsafe(target, Effect.succeed(event.data))
			}
		})
	})
	worker.addEventListener('error', event => {
		for (const deferred of MutableHashMap.values(open)) {
			Deferred.doneUnsafe(deferred, Effect.fail(new StretchError({cause: event, message: 'Stretch worker crashed'})))
		}
		MutableHashMap.clear(open)
	})
	const semaphore = Semaphore.makeUnsafe(1)
	return {
		destroy() {
			worker.terminate()
		},
		send(makeRequest: (id: number) => StretchWorkerRequest, transfer: readonly Transferable[] = Array.empty()) {
			return semaphore.withPermits(1)(
				Effect.gen(function* () {
					MutableRef.increment(nextId)
					const deferred = yield* Deferred.make<StretchWorkerResponseEncoded, StretchError>()
					MutableHashMap.set(open, nextId.current, deferred)
					worker.postMessage(makeRequest(nextId.current), {transfer: [...transfer]})
					return yield* Deferred.await(deferred)
				})
			)
		}
	}
}

export type WorkerBackend = StretchBackend & {
	readonly unpackFigure: (pack: FigurePack) => Effect.Effect<FigureMesh, StretchError>
}

// A file this page was built with.
function fetchBytes(url: string) {
	return fetchDecoded(
		HttpClientRequest.get(new URL(url, location.href)),
		response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer),
		'60 seconds'
	).pipe(
		retryRead('500 millis'),
		Effect.mapError(cause => new StretchError({cause, message: `Download failed: ${url}`}))
	)
}

export const createWorkerBackend = Effect.fnUntraced(function* () {
	const services = yield* Effect.context<HttpClient.HttpClient>()
	const landWorker = makeSerialWorker()
	const pressWorker = makeSerialWorker()
	const openedPress = yield* Effect.cached(
		fetchBytes(pressWasmUrl).pipe(
			Effect.flatMap(wasmBytes => pressWorker.send(id => ({id, kind: WorkerKind.Press, wasmBytes}), [wasmBytes])),
			Effect.provide(services)
		)
	)

	return {
		buildStretch(spec) {
			return Effect.flatMap(
				landWorker.send(id => ({builder: spec.builder, id, kind: WorkerKind.Land, recipe: spec.recipe})),
				response =>
					response.kind === WorkerKind.Land && Predicate.isNotUndefined(response.land)
						? Effect.succeed(Tuple.make(decodeStretchFromWorker(response.land), response.ms))
						: Effect.fail(new StretchError({cause: response.bad, message: 'Land build failed'}))
			)
		},
		destroy() {
			landWorker.destroy()
			pressWorker.destroy()
		},
		paintSheet(name) {
			return Effect.gen(function* () {
				yield* openedPress
				const response = yield* pressWorker.send(id => ({id, kind: WorkerKind.Sheet, name}))
				if (response.kind === WorkerKind.Sheet && Predicate.isNotUndefined(response.sheet)) {
					return Tuple.make(response.sheet, response.ms)
				}
				return yield* Effect.fail(new StretchError({cause: response.bad, message: 'Sheet paint failed'}))
			})
		},
		unpackFigure(pack) {
			return Effect.gen(function* () {
				const [bytes] = yield* Effect.all([Effect.provide(fetchBytes(pack.url), services), openedPress], {
					concurrency: 2
				})
				const response = yield* pressWorker.send(id => ({bytes, id, kind: WorkerKind.Figure, pack}), [bytes])
				if (Predicate.isNotUndefined(response.figure)) return response.figure
				return yield* Effect.fail(new StretchError({cause: response.bad, message: 'Figure unpacking failed'}))
			})
		}
	} satisfies WorkerBackend
})

export class StretchLoader {
	readonly far: Option.Option<StretchEntry>
	readonly onPart: Option.Option<(name: string, workMs: number) => void>
	readonly stats: StretchStats = {late: 0, log: Array.empty(), worst: 0}

	private readonly ahead: number
	private readonly backend: StretchBackend
	private hereIndex = -1
	private readonly nowMs: () => number
	private readonly painted = MutableHashMap.empty<string, Deferred.Deferred<void, StretchError>>()
	private queue: readonly UploadJob[] = Array.empty()
	private readonly state = MutableHashMap.empty<string, StretchEntry>()
	private readonly target: StretchUploadTarget
	private readonly way: readonly StretchEntry[]

	constructor(options: StretchLoaderOptions) {
		this.ahead = options.ahead ?? AHEAD_STRETCHES
		this.backend = options.backend
		this.nowMs = options.nowMs ?? (() => performance.now())
		this.onPart = Option.fromUndefinedOr(options.onPart)
		this.target = options.target
		const entries = Array.map(options.list, spec => {
			const entry: StretchEntry = {extra: Option.none(), is: 'away', spec, turn: 0}
			MutableHashMap.set(this.state, spec.id, entry)
			return entry
		})
		this.far = Array.findFirst(entries, entry => entry.spec.id === 'far')
		this.way = Array.filter(entries, entry => entry.spec.id !== 'far')
	}

	private indexAt(metres: number) {
		return pipe(
			this.way,
			Array.findFirstIndex(entry => metres < entry.spec.to),
			Option.getOrElse(() => Number.max(0, Number.decrement(this.way.length)))
		)
	}

	enqueueSheetMip(name: string, level: number, result: SheetMipResult, done: Deferred.Deferred<void>) {
		const mip = result.mips[level]
		if (Predicate.isUndefined(mip)) return
		const w = Math.floor(result.w / 2 ** level)
		const heightPx = Math.floor(result.h / 2 ** level)
		const step = Number.clamp(Math.floor((PIECE_BYTES * 1.6) / (w * 4)) * 4, {maximum: heightPx, minimum: 4})
		const y = MutableRef.make(0)
		while (y.current < heightPx) {
			const rowStart = y.current
			const rows = Number.min(step, heightPx - rowStart)
			const isLast = level === Number.decrement(result.mips.length) && rowStart + rows >= heightPx
			this.queue = [
				...this.queue,
				{
					end: isLast
						? Option.some(() => {
								Deferred.doneUnsafe(done, Effect.void)
							})
						: Option.none(),
					key: Option.none(),
					more: false,
					run: () => {
						this.target.sheetPiece(name, level, rowStart, rows, mip.subarray(rowStart * w, (rowStart + rows) * w))
						return true
					}
				}
			]
			y.current += step
		}
	}

	stepUpload() {
		const job = this.queue[0]
		if (Predicate.isUndefined(job)) return false
		const t0 = this.nowMs()
		const done = job.run()
		const ms = this.nowMs() - t0
		if (ms > this.stats.worst) this.stats.worst = ms
		if (!job.more || done) {
			this.queue = Array.filter(this.queue, item => item !== job)
			Option.map(job.end, fn => {
				fn()
			})
		}
		return true
	}

	ensureSheet(name: string) {
		return Effect.suspend(() => {
			if (this.target.sheet(name) >= 0) return Effect.void
			return pipe(
				this.painted,
				MutableHashMap.get(name),
				Option.match({
					onNone: () => {
						const shared = Deferred.makeUnsafe<void, StretchError>()
						MutableHashMap.set(this.painted, name, shared)
						return Effect.gen({self: this}, function* () {
							const [result, ms] = yield* this.backend.paintSheet(name)
							this.stats.log[this.stats.log.length] = [`sheet ${name}`, Number.round(ms, 0)]
							Option.map(this.onPart, report => {
								report(`sheet:${name}`, ms)
							})
							const done = yield* Deferred.make<void>()
							forRange(0, result.mips.length, level => {
								this.enqueueSheetMip(name, level, result, done)
							})
							if (Array.isReadonlyArrayNonEmpty(result.mips)) yield* Deferred.await(done)
						}).pipe(
							Effect.onExit(exit => Deferred.done(shared, exit)),
							Effect.ensuring(
								Effect.sync(() => {
									MutableHashMap.remove(this.painted, name)
								})
							)
						)
					},
					onSome: Deferred.await
				})
			)
		})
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
		if (this.isTurn(id, mine)) this.setEntry(id, entry => ({...entry, is: nextState}))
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
					this.setEntry(id, entry => ({...entry, is: 'coming', turn: mine}))
					return Effect.tapError(
						Effect.gen({self: this}, function* () {
							const [built, ms] = yield* this.backend.buildStretch(initial.spec)
							if (!this.isTurn(id, mine)) return
							for (const sheetName of built.body.sheets) {
								yield* this.ensureSheet(sheetName)
								if (!this.isTurn(id, mine)) return
							}
							this.setEntry(id, entry => ({...entry, extra: Option.some(built.extra), is: 'loading'}))
							this.stats.log[this.stats.log.length] = [id, Number.round(ms, 0)]
							Option.map(this.onPart, report => {
								report(id, ms)
							})
							this.target.init(id, built.body)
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
							Effect.sync(() => {
								this.setTurnState(id, mine, 'away')
							})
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
				this.setEntry(id, current => ({...current, is: 'away', turn: Number.increment(current.turn)}))
				this.queue = Array.filter(this.queue, queued => !Option.contains(queued.key, id))
				if (was === 'loading' || was === 'here') this.target.drop(id)
			})
		)
	}

	plan(metres: number) {
		if (Array.isReadonlyArrayEmpty(this.way)) return Array.empty<Effect.Effect<void, StretchError>>()
		const index = this.indexAt(metres)
		if (index === this.hereIndex) return Array.empty<Effect.Effect<void, StretchError>>()
		this.hereIndex = index
		// Drop behind/out-of-window first so a GPU slot is free before bringing new stretches.
		forRange(0, this.way.length, k => {
			const entry = this.way[k]
			if (
				Predicate.isNotUndefined(entry) &&
				!Number.between(k, {maximum: index + this.ahead, minimum: Number.decrement(index)})
			) {
				this.leaveId(entry.spec.id)
			}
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
			return Result.succeed(
				Effect.tapError(this.bringId(wayEntry.spec.id), () =>
					Effect.sync(() => {
						this.hereIndex = -1
					})
				)
			)
		})
		const currentWay = this.way[index]
		if (
			Predicate.isNotUndefined(currentWay) &&
			!pipe(
				this.state,
				MutableHashMap.get(currentWay.spec.id),
				Option.exists(item => item.is === 'here')
			)
		) {
			this.stats.late = Number.increment(this.stats.late)
		}
		return starts
	}

	first(metres = 0) {
		return Effect.gen({self: this}, function* () {
			const firstStretch = this.way[this.indexAt(metres)]
			const initial = [
				...Option.match(this.far, {onNone: () => [], onSome: far => [this.bringId(far.spec.id)]}),
				...(Predicate.isNotUndefined(firstStretch) ? [this.bringId(firstStretch.spec.id)] : [])
			]
			const active = MutableRef.make(true)
			const fiber = yield* Effect.forkChild(
				Effect.whileLoop({
					body: () =>
						Effect.andThen(
							Effect.sync(() => {
								forRange(0, 24, () => {
									this.stepUpload()
								})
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
			for (const task of this.plan(metres)) {
				yield* pipe(task, Effect.ignore({log: 'Warn', message: 'Ahead stretch load failed'}), Effect.forkChild)
			}
		})
	}

	busy() {
		return this.queue.length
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

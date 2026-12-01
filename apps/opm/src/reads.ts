import {Command, Route, Router, Subscription} from '@effect/ui'

import {
	Array,
	Boolean,
	Cause,
	Context,
	Effect,
	Equal,
	Filter,
	Function,
	HashMap,
	MutableRef,
	Layer,
	Option,
	Order,
	Redacted,
	Schema,
	Semaphore,
	Stream,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import type {Absent} from '@deslop/components/model'
import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {isDeniedCause, isDropped, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {observePushTokens} from '@deslop/runtime/client/push'
import {Shell, observeRead} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, isDenied} from '@deslop/runtime/shared/auth'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {
	ChapterEntry,
	ChapterIdentity,
	ChapterNumberFromString,
	ChaptersError,
	Manifest,
	ReadingTurn,
	ReadingWrite,
	Series,
	byChapterNumber,
	keyOf
} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion} from '#chapters/contract.ts'
import {PageDevice, Progress, SavedChapters, amendPlace, pendingPlaces, progressWith} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'
import type {ChapterBundle} from '#push/contract.ts'

export type OpmRoute = typeof OpmRoute.Type
export const OpmRoute = Route.union({
	Library: Route.make('/', {
		search: {chapter: Schema.optional(ChapterNumberFromString), series: Schema.optional(Series)}
	}),
	NotFound: Route.make('/*')
})

export function libraryOf(route: OpmRoute) {
	if (OpmRoute.isAnyOf(['Library'])(route)) return route
	return OpmRoute.Library({params: {}, search: {}})
}

export function seriesOf(route: OpmRoute) {
	return libraryOf(route).search.series ?? 'manga'
}

export function targetOf(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route) || route.search.chapter === undefined) return undefined
	return {number: route.search.chapter, series: seriesOf(route)} satisfies ChapterIdentity
}

type ReadError = typeof ReadError.Type
const ReadError = Schema.Union([
	AuthError,
	ChaptersError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
export const CatalogueRead = AsyncResult.Schema({error: ReadError, success: Schema.Array(ChapterEntry)})
export const ManifestRead = AsyncResult.Schema({error: ReadError, success: Manifest})
export const ProgressRead = AsyncResult.Schema({error: ReadError, success: Progress})
export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

export function chapterLink(linkScheme: string) {
	type ChapterActivityLink = typeof ChapterActivityLink.Type
	const ChapterActivityLink = Schema.TemplateLiteralParser([
		linkScheme,
		'://chapter/',
		Series,
		'/',
		ChapterNumberFromString
	])

	return (url: string) =>
		Option.map(Schema.decodeUnknownOption(ChapterActivityLink)(url), parts => ({
			followed: Effect.void,
			path: OpmRoute.print(OpmRoute.Library({params: {}, search: {chapter: parts[4], series: parts[2]}}))
		}))
}

const reduceChapters = listReducer<ChapterEntry, ChapterKey>(Order.flip(byChapterNumber), keyOf)

const offlineRead = AuthError.make({error: 'temporarily_unavailable', message: 'OPM is offline.'})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const device = Option.getOrUndefined(yield* Effect.serviceOption(PageDevice))
	const snapshot = shell.snapshot(SavedChapters)
	const copy = yield* Boolean.match(device === undefined, {
		onFalse: () => Effect.map(snapshot.load, Option.getOrUndefined),
		onTrue: () => Effect.undefined
	})
	const remembered = MutableRef.make({generation: 0, value: copy?.value ?? SavedChapters.make({manifests: []})})
	const permit = Semaphore.makeUnsafe(1)
	const refusedAtom = Atom.keepAlive(Atom.make(Option.none<number>()))
	const deviceRegistry = yield* AtomRegistry.AtomRegistry
	const availableAtom = Atom.readable(get => {
		if (
			copy === undefined ||
			get(shell.blocked) ||
			Option.contains(get(refusedAtom), 0) ||
			get(shell.credentials) !== 0
		) {
			return undefined
		}
		const answer = get(shell.account)
		if (AsyncResult.isFailure(answer) && Option.exists(Cause.findErrorOption(answer.cause), isDropped)) return copy
		if (AsyncResult.isSuccess(answer)) return copy
		return undefined
	})
	const offlineAtom = Atom.readable(get => {
		const found = get(availableAtom)
		if (found !== undefined && !AsyncResult.isSuccess(get(shell.account))) return found.signOut
		return undefined
	})
	if (device !== undefined && copy !== undefined) {
		yield* pipe(
			copy.value.manifests,
			Effect.forEach(device.manifest, {concurrency: 1, discard: true}),
			Effect.ignore({log: 'Warn'})
		)
	}

	function remember(generation: number, change: (saved: SavedChapters) => SavedChapters, revision?: Manifest) {
		if (device === undefined) return Effect.void
		return permit.withPermit(
			Effect.gen(function* () {
				function current() {
					return (
						deviceRegistry.get(shell.credentials) === generation &&
						!deviceRegistry.get(shell.blocked) &&
						!Option.contains(deviceRegistry.get(refusedAtom), generation) &&
						AsyncResult.isSuccess(deviceRegistry.get(shell.account))
					)
				}
				if (!current()) return
				const before = MutableRef.get(remembered)
				const same = before.generation === generation
				const base = Boolean.match(same, {onFalse: () => ({manifests: []}), onTrue: () => before.value})
				const value = change(base)
				if (!same || !Equal.equals(value, base)) {
					yield* snapshot.save(generation, value)
					if (!current()) return
					MutableRef.set(remembered, {generation, value})
				}
				if (revision !== undefined) {
					yield* Effect.ignore(device.manifest(revision), {log: 'Warn'})
				}
			})
		)
	}

	function withCopy<A, E>(
		live: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
		select: (saved: SavedChapters) => A | Absent
	) {
		if (device === undefined) return live
		return Atom.readable(
			get => {
				const result = get(live)
				if (Option.isSome(AsyncResult.value(result))) return result
				const generation = get(shell.credentials)
				if (get(shell.blocked) || Option.contains(get(refusedAtom), generation)) return result
				if (get(availableAtom) === undefined && !AsyncResult.isSuccess(get(shell.account))) return result
				if (AsyncResult.isFailure(result) && isDeniedCause(result.cause)) return result
				const cached = MutableRef.get(remembered)
				if (cached.generation !== generation) return result
				const value = select(cached.value)
				if (value === undefined) return result
				return AsyncResult.failureWithPrevious(Cause.fail(offlineRead), {
					previous: Option.some(AsyncResult.success(value))
				})
			},
			() => deviceRegistry.refresh(live)
		)
	}

	const reopen = Effect.gen(function* () {
		if (device === undefined) return
		const router = yield* Router.Router
		const start = router.location()
		if (start.url !== '/' || !(yield* device.reopenDefault)) return
		yield* pipe(
			Atom.toStream(availableAtom),
			Stream.filterMap(Filter.fromPredicateOption(value => Option.fromUndefinedOr(value?.value.resume))),
			Stream.take(1),
			Stream.runForEach(chapter => {
				if (router.location() !== start || deviceRegistry.get(availableAtom) === undefined) return Effect.void
				return router.replace(OpmRoute.Library({params: {}, search: {chapter: chapter.number, series: chapter.series}}))
			})
		)
	})

	class Client extends AtomRpc.Service<Client>()('Opm/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const placesAtom = Atom.keepAlive(
		Atom.writable<Places, Places>(
			get => {
				get(shell.credentials)
				return HashMap.empty()
			},
			(ctx, next) => ctx.setSelf(next)
		)
	)
	const sequence = MutableRef.make(0)
	const writePermit = Semaphore.makeUnsafe(1)
	const chain = MutableRef.make({
		generation: -1,
		versions: HashMap.empty<ChapterKey, {opened: ProgressVersion; saved: ProgressVersion}>()
	})

	function clearOnDenial<A, E, R>(get: Atom.AtomContext, source: Stream.Stream<A, E, R>) {
		const generation = get(shell.credentials)
		return Stream.tapCause(source, cause =>
			Effect.suspend(() => {
				if (generation !== get.once(shell.credentials) || !isDeniedCause(cause)) return Effect.void
				get.set(placesAtom, HashMap.empty())
				if (device === undefined) return Effect.void
				get.set(refusedAtom, Option.some(generation))
				MutableRef.set(remembered, {generation, value: {manifests: []}})
				return shell.refuseSnapshot(generation)
			})
		)
	}

	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)

	function liveRead<A, E>(source: (generation: number) => Stream.Stream<A, E, Client>) {
		return Client.runtime.atom(get => {
			const generation = get(shell.credentials)
			if (device !== undefined && Option.isNone(get(signedInAtom))) return Stream.never
			return keepValueThroughOutages(get, clearOnDenial(get, source(generation)), reconnectOnDrop)
		})
	}

	const chaptersAtom = liveRead(generation =>
		Stream.tap(
			foldDeltas(Stream.unwrap(Effect.map(Client, call => call('chapters.events', undefined))), reduceChapters),
			catalogue => remember(generation, previous => ({...previous, catalogue}))
		)
	)
	const progressAtom = liveRead(generation =>
		pipe(
			Stream.unwrap(Effect.map(Client, call => call('chapters.progress', undefined))),
			Stream.scan(() => ({epoch: '', positions: HashMap.empty(), version: 0}) satisfies Progress, progressWith),
			Stream.drop(1),
			Stream.tap(progress => remember(generation, previous => ({...previous, progress})))
		)
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) => {
		const key = keyOf(chapter)

		return withCopy(
			Atom.setIdleTTL(
				liveRead(generation =>
					Stream.tap(Stream.unwrap(Effect.map(Client, call => call('chapters.manifest', chapter))), manifest =>
						remember(
							generation,
							saved => ({
								...saved,
								manifests: Array.take(
									[manifest, ...Array.filter(saved.manifests, previous => previous.key !== key)],
									24
								)
							}),
							manifest
						)
					)
				),
				0
			),
			saved => {
				const manifest = Option.getOrUndefined(Array.findFirst(saved.manifests, candidate => candidate.key === key))
				if (manifest === undefined) return undefined
				if (!Manifest.isAnyOf(['Selected'])(manifest) || saved.progress === undefined) return manifest
				return {
					...manifest,
					chapter: {
						...manifest.chapter,
						reading: pipe(
							saved.progress.positions,
							HashMap.get(key),
							Option.map(point => point.position),
							Option.orElse(() => manifest.chapter.reading)
						)
					}
				}
			}
		)
	})
	const chaptersViewAtom = withCopy(chaptersAtom, saved => saved.catalogue)
	const progressView = withCopy(progressAtom, saved => saved.progress)
	const progressViewAtom = Atom.make(get => {
		const progress = get(progressView)
		return {places: pendingPlaces(get(placesAtom), Option.getOrUndefined(AsyncResult.value(progress))), progress}
	})

	const writesAtom = Atom.keepAlive(
		Atom.fn(
			(
				request: {generation: number; readerVisit: number; resume?: ChapterIdentity; updates: readonly ReadingTurn[]},
				get
			) =>
				Effect.gen(function* () {
					function active() {
						return (
							request.generation === get(shell.credentials) &&
							!get(shell.blocked) &&
							Option.isSome(AsyncResult.value(get(shell.account)))
						)
					}
					function keep(change: (current: Places) => Places) {
						return Effect.sync(() => {
							if (active()) get.set(placesAtom, change(get(placesAtom)))
						})
					}
					if (!active()) return
					const resume = request.resume
					if (resume !== undefined) yield* remember(request.generation, saved => ({...saved, resume}))
					if (Array.isReadonlyArrayEmpty(request.updates)) return
					const order = MutableRef.incrementAndGet(sequence)
					yield* keep(current =>
						Array.reduce(
							request.updates,
							pendingPlaces(current, Option.getOrUndefined(AsyncResult.value(get(progressAtom)))),
							(pending, update) =>
								HashMap.set(pending, keyOf(update.position), {
									...update,
									readerVisit: request.readerVisit,
									sequence: order
								})
						)
					)
					yield* writePermit.withPermit(
						Effect.forEach(
							request.updates,
							update =>
								Effect.suspend(() => {
									if (!active()) return Effect.void
									const key = keyOf(update.position)
									if (MutableRef.get(chain).generation !== request.generation) {
										MutableRef.set(chain, {generation: request.generation, versions: HashMap.empty()})
									}
									// Chain acknowledgements for this base only; never retry a turn against another reader's commit.
									const base = pipe(
										MutableRef.get(chain).versions,
										HashMap.get(key),
										Option.filter(point => update.mark !== true && Equal.equals(point.opened, update.base)),
										Option.map(point => point.saved),
										Option.getOrElse(Function.constant(update.base))
									)
									return pipe(
										Effect.flatMap(get.result(Client.runtime), context =>
											pipe(
												Client,
												Effect.flatMap(call => call('chapters.write', {...update, base})),
												Effect.provideContext(context)
											)
										),
										writeOutcome,
										Effect.matchCauseEffect({
											onFailure: cause => {
												if (isDeniedCause(cause)) {
													return Effect.andThen(
														keep(() => HashMap.empty()),
														Effect.sync(shell.recheck)
													)
												}
												const problem = Option.match(Cause.findErrorOption(cause), {
													onNone: Function.constant('The reading position could not be saved.'),
													onSome: error => error.message
												})
												return keep(current => amendPlace(current, key, order, problem))
											},
											onSuccess: ReadingWrite.match({
												Saved: ack =>
													Effect.sync(() => {
														if (!active()) return
														MutableRef.update(chain, state => ({
															...state,
															versions: Boolean.match(update.mark === true, {
																onFalse: () => HashMap.set(state.versions, key, {opened: update.base, saved: ack.base}),
																onTrue: () => HashMap.remove(state.versions, key)
															})
														}))
													}),
												Stale: () =>
													keep(current =>
														amendPlace(
															current,
															key,
															order,
															'The saved position changed before this turn could be saved.',
															true
														)
													)
											})
										})
									)
								}),
							{concurrency: 1, discard: true}
						)
					)
				}),
			{concurrent: true}
		)
	)

	function isSignedIn(registry: AtomRegistry.AtomRegistry, generation: number) {
		return Option.contains(registry.get(signedInAtom), generation)
	}

	function registerToken(token: ApnsToken, bundle: ChapterBundle, generation: number) {
		return Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!isSignedIn(registry, generation)) {
				return yield* AuthError.make({error: 'access_denied', message: 'The account changed'})
			}
			yield* pipe(
				Client,
				Effect.flatMap(call => call('push.register', {bundle, kind: 'start', token: Redacted.make(token)})),
				Effect.provideContext(context),
				Effect.tapError(error =>
					Effect.sync(() => {
						if (isDenied(error) && isSignedIn(registry, generation)) shell.recheck()
					})
				)
			)
		})
	}

	return {
		account: shell.account,
		chaptersAtom: chaptersViewAtom,
		credentials: shell.credentials,
		isSignedIn,
		liveChaptersAtom: chaptersAtom,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: device !== undefined,
		offline: offlineAtom,
		progressAtom,
		progressViewAtom,
		registerToken,
		reopen: Effect.provideService(reopen, AtomRegistry.AtomRegistry, deviceRegistry),
		signedInAtom,
		writesAtom
	}
})

export class OpmReads extends Context.Service<OpmReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/opm/reads/OpmReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

export function watchManifest<M>(
	chapter: ChapterIdentity,
	message: (value: {key: ChapterKey; result: typeof ManifestRead.Type}) => M
) {
	const key = keyOf(chapter)
	return Subscription.make(`manifest:${key}`, key, () =>
		observeRead(
			OpmReads.useSync(reads => reads.manifestAtom(chapter)),
			result => message({key, result})
		)
	)
}

// The push-to-start tokens an iPhone reports once Live Activities allow them; the web has none.
export class ChapterTokens extends Context.Service<
	ChapterTokens,
	Stream.Stream<{readonly bundle: ChapterBundle; readonly value: unknown}>
>()('@deslop/opm/reads/ChapterTokens') {}

// Tells the server each token this iPhone reports, for as long as someone is signed in.
export const registerChapters = Stream.unwrap(
	Effect.gen(function* () {
		const reads = yield* OpmReads
		const tokens = yield* ChapterTokens
		const accountRecovered = pipe(
			Atom.toStream(reads.account),
			Stream.filterMap(Filter.fromPredicateOption(AsyncResult.value)),
			// Foreground rechecks Auth. An outage keeps the same account, not a new approval.
			Stream.changesWith((previous, current) => previous === current),
			Stream.drop(1)
		)
		const socketRecovered = pipe(
			Atom.toStream(reads.liveChaptersAtom),
			Stream.filterMap(
				Filter.fromPredicateOption(result => {
					if (AsyncResult.isSuccess(result)) return Option.some(true)
					if (AsyncResult.isFailure(result) && Option.exists(Cause.findErrorOption(result.cause), isDropped)) {
						return Option.some(false)
					}
					return Option.none()
				})
			),
			Stream.changes,
			Stream.drop(1),
			Stream.filter(Function.identity)
		)
		const recovered = pipe(accountRecovered, Stream.merge(socketRecovered), Stream.as(undefined))
		return pipe(
			Atom.toStream(reads.signedInAtom),
			Stream.changes,
			Stream.switchMap(
				Option.match({
					onNone: () => Stream.empty,
					onSome: generation =>
						observePushTokens(tokens, recovered, (token, event) => reads.registerToken(token, event.bundle, generation))
				})
			),
			Stream.drain
		)
	})
)

// Saves where a page turn left a reader, in order, and keeps the places a dropped connection could not save.
export class Save extends Command.Service<Save>()('Opm/Save', {
	args: {
		generation: Schema.Natural,
		readerVisit: Schema.Natural,
		resume: Schema.optionalKey(ChapterIdentity),
		updates: Schema.Array(ReadingTurn)
	}
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* OpmReads
			const registry = yield* AtomRegistry.AtomRegistry
			return request => Effect.sync(() => registry.set(reads.writesAtom, request))
		})
	)
}

export class RetryCatalogue extends Command.Service<RetryCatalogue>()('Opm/RetryCatalogue', {args: {}}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* OpmReads
			const registry = yield* AtomRegistry.AtomRegistry
			return () => Effect.sync(() => registry.refresh(reads.liveChaptersAtom))
		})
	)
}

export function saveProgress(
	model: {generation: number; readerVisit: number},
	updates: readonly ReadingTurn[],
	resume?: ChapterIdentity
) {
	return Command.asNoop(
		Save.make({
			generation: model.generation,
			readerVisit: model.readerVisit,
			...(resume !== undefined && {resume}),
			updates
		})
	)
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = pipe(Save.layer, Layer.merge(RetryCatalogue.layer), Layer.provideMerge(OpmReads.layer))

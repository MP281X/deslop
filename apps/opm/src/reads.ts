import {Command, Route} from '@effect/ui'

import {
	Array,
	Cause,
	Context,
	Effect,
	Equal,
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
	String,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'

import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {registerPushToken} from '@deslop/runtime/client/push'
import {Shell} from '@deslop/runtime/client/shell'
import {ApnsToken} from '@deslop/runtime/shared/apns'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {
	ChapterIdentity,
	ChapterNumberFromString,
	ReadingTurn,
	ReadingWrite,
	Series,
	byChapterNumber,
	keyOf
} from '#chapters/contract.ts'
import type {ChapterEntry, ChapterKey, ProgressVersion} from '#chapters/contract.ts'
import {amendPlace, pendingPlaces, progressWith} from '#chapters/shared.ts'
import type {Places, Progress} from '#chapters/shared.ts'
import type {ChapterBundle} from '#push/contract.ts'
import {variant} from '#push/shared.ts'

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

export function targetOf(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route) || route.search.chapter === undefined) return undefined
	return {number: route.search.chapter, series: route.search.series ?? 'manga'} satisfies ChapterIdentity
}

const reduceChapters = listReducer<ChapterEntry, ChapterKey>(Order.flip(byChapterNumber), keyOf)

function makeReads(shell: Context.Service.Shape<typeof Shell>) {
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
			Effect.sync(() => {
				if (generation === get.once(shell.credentials) && isDeniedCause(cause)) get.set(placesAtom, HashMap.empty())
			})
		)
	}

	const chaptersAtom = Client.runtime.atom(get =>
		keepValueThroughOutages(
			get,
			clearOnDenial(
				get,
				foldDeltas(Stream.unwrap(Effect.map(Client, call => call('chapters.events', undefined))), reduceChapters)
			),
			reconnectOnDrop
		)
	)
	const progressAtom = Client.runtime.atom(get =>
		keepValueThroughOutages(
			get,
			clearOnDenial(
				get,
				pipe(
					Stream.unwrap(Effect.map(Client, call => call('chapters.progress', undefined))),
					Stream.scan(() => ({epoch: '', positions: HashMap.empty(), version: 0}) satisfies Progress, progressWith),
					Stream.drop(1)
				)
			),
			reconnectOnDrop
		)
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) =>
		Atom.setIdleTTL(
			Client.runtime.atom(get =>
				keepValueThroughOutages(
					get,
					clearOnDenial(get, Stream.unwrap(Effect.map(Client, call => call('chapters.manifest', chapter)))),
					reconnectOnDrop
				)
			),
			0
		)
	)
	const progressViewAtom = Atom.make(get => {
		const progress = get(progressAtom)
		return {places: pendingPlaces(get(placesAtom), Option.getOrUndefined(AsyncResult.value(progress))), progress}
	})

	const writesAtom = Atom.keepAlive(
		Atom.fn(
			(request: {generation: number; readerVisit: number; updates: readonly ReadingTurn[]}, get) =>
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
					const context = yield* get.result(Client.runtime)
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
										Option.filter(point => Equal.equals(point.opened, update.base)),
										Option.map(point => point.saved),
										Option.getOrElse(Function.constant(update.base))
									)
									return pipe(
										Effect.flatMap(Client, call => call('chapters.write', {...update, base})),
										Effect.provideContext(context),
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
															versions: HashMap.set(state.versions, key, {opened: update.base, saved: ack.base})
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

	function registerToken(value: string, bundle: ChapterBundle) {
		return Effect.gen(function* () {
			const token = yield* Schema.decodeEffect(ApnsToken)(String.toLowerCase(value))
			const context = yield* AtomRegistry.getResult(yield* AtomRegistry.AtomRegistry, Client.runtime)
			yield* registerPushToken(
				pipe(
					Client,
					Effect.flatMap(call => call('push.register', {bundle, kind: 'start', token: Redacted.make(token)})),
					Effect.provideContext(context)
				)
			)
		})
	}

	return {
		account: shell.account,
		chaptersAtom,
		credentials: shell.credentials,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		progressAtom,
		progressViewAtom,
		registerToken,
		writesAtom
	}
}

export class OpmReads extends Context.Service<OpmReads, ReturnType<typeof makeReads>>()('@deslop/opm/reads/OpmReads') {
	static readonly layer = Layer.effect(this, Effect.map(Shell, makeReads))
}

// The push-to-start tokens an iPhone reports once Live Activities allow them; the web has none.
export class ChapterTokens extends Context.Service<ChapterTokens, Stream.Stream<string>>()(
	'@deslop/opm/reads/ChapterTokens'
) {}

// Tells the server each token this iPhone reports, for as long as someone is signed in.
export const registerChapters = Stream.unwrap(
	Effect.gen(function* () {
		const reads = yield* OpmReads
		return pipe(
			Stream.changes(yield* ChapterTokens),
			Stream.switchMap(value => Stream.fromEffectDrain(reads.registerToken(value, variant.bundle))),
			Stream.catch(cause =>
				Stream.fromEffectDrain(Effect.logWarning('Live Activities could not be set up on this iPhone', cause))
			)
		)
	})
)

// Saves where a page turn left a reader, in order, and keeps the places a dropped connection could not save.
export class Save extends Command.Service<Save>()('Opm/Save', {
	args: {generation: Schema.Natural, readerVisit: Schema.Natural, updates: Schema.Array(ReadingTurn)}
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
			return () => Effect.sync(() => registry.refresh(reads.chaptersAtom))
		})
	)
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = pipe(Save.layer, Layer.merge(RetryCatalogue.layer), Layer.provideMerge(OpmReads.layer))

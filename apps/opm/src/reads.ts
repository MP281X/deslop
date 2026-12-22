import {
	DateTime,
	Array,
	Struct,
	Tuple,
	Queue,
	Schedule,
	Cause,
	Context,
	Effect,
	Function,
	HashMap,
	MutableRef,
	Layer,
	Option,
	Predicate,
	Redacted,
	Schema,
	Stream,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Subscription} from 'effect/ui'

import {isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {observeRead} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, AuthReason, isDenied} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {ChapterEntry, ChapterIdentity, ChaptersError, Manifest, ProgressVersion, keyOf} from '#chapters/contract.ts'
import type {ChapterKey, ReadingSave} from '#chapters/contract.ts'
import {
	Catalogue,
	PlannedSave,
	Progress,
	catalogueWith,
	pendingPlaces,
	progressWith,
	savedManifest
} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'
import {NOTHING_SAVED, chapterSnapshot} from '#offline/screen.ts'
import {progressWrites, unsentWrites} from '#progress/screen.ts'
import {
	isSettled,
	manifestWithUnsent,
	reconciled,
	recorded,
	stillUnsent,
	turnedAt,
	withUnsent
} from '#progress/shared.ts'
import type {UnsentPlaces} from '#progress/shared.ts'
import type {ChapterBundle} from '#push/contract.ts'

export type ReadError = typeof ReadError.Type
export const ReadError = Schema.Union([
	AuthError,
	ChaptersError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
export type CatalogueRead = typeof CatalogueRead.Type
export const CatalogueRead = AsyncResult.Schema({error: ReadError, success: Schema.Array(ChapterEntry)})
export type ManifestRead = typeof ManifestRead.Type
export const ManifestRead = AsyncResult.Schema({error: ReadError, success: Manifest})
export type ProgressRead = typeof ProgressRead.Type
export const ProgressRead = AsyncResult.Schema({error: ReadError, success: Progress})

const NO_CATALOGUE = Catalogue.make({entries: [], revision: ''})
const NO_PROGRESS = Progress.make({epoch: '', positions: HashMap.empty(), version: 0})

const makeReads = Effect.fnUntraced(function* () {
	const snapshot = yield* chapterSnapshot
	const owner = yield* AtomRegistry.AtomRegistry

	class Client extends AtomRpc.Service<Client>()('Opm/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: snapshot.shell.protocol
	}) {}

	const placesAtom = Atom.keepAlive(
		Atom.writable<Places, Places>(
			get => {
				get(snapshot.shell.credentials)
				return HashMap.empty()
			},
			(ctx, next) => ctx.setSelf(next)
		)
	)
	// What an iPhone read that the server has not taken, from the copy reopened at launch on, for as long as the sign-in lasts.
	const unsentAtom = Atom.keepAlive(
		Atom.writable<UnsentPlaces, UnsentPlaces>(
			get => {
				get(snapshot.shell.credentials)
				return HashMap.fromIterable(Array.map(snapshot.held().unsent, place => Tuple.make(place.key, place)))
			},
			(ctx, next) => ctx.setSelf(next)
		)
	)
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(
			get(snapshot.shell.credentials),
			() => !get(snapshot.shell.blocked) && AsyncResult.isSuccess(get(snapshot.shell.account))
		)
	)

	// Asks for another round of sending what an iPhone kept: a page was read, or the server answers again.
	const rounds = yield* Queue.sliding<void>(1)

	function liveRead<A, E>(
		source: Stream.Stream<A, E, Client>,
		remember: (generation: number, value: A) => Effect.Effect<void>
	) {
		return snapshot.shell.stream(Client.runtime, (get, generation) => {
			if (Predicate.isNotUndefined(snapshot.device) && Option.isNone(get(signedInAtom))) return Stream.never
			return keepValueThroughOutages(
				get,
				source.pipe(
					Stream.tap(value => remember(generation, value)),
					Stream.tapCause(cause => {
						if (generation !== get.once(snapshot.shell.credentials) || !isDeniedCause(cause)) return Effect.void
						get.set(placesAtom, HashMap.empty())
						get.set(unsentAtom, HashMap.empty())
						get.set(snapshot.refusedAtom, Option.some(generation))
						MutableRef.set(snapshot.remembered, {
							...MutableRef.get(snapshot.remembered),
							generation,
							value: NOTHING_SAVED
						})
						return snapshot.shell.refuseSnapshot(generation)
					})
				),
				reconnectOnDrop
			)
		})
	}

	// Each connection opens from what this device already holds, so the server only sends what changed since.
	const chaptersAtom = Atom.map(
		liveRead(
			Stream.unwrap(
				Effect.map(Client, call => {
					const held = snapshot.held().catalogue
					const start = Option.getOrElse(held, Function.constant(NO_CATALOGUE))
					return call('chapters.events', {held: Option.map(held, Struct.get('revision'))}).pipe(
						Stream.scan(Function.constant(start), catalogueWith),
						Stream.drop(1)
					)
				})
			),
			(generation, catalogue) => snapshot.remember(generation, {catalogue})
		),
		AsyncResult.map(Struct.get('entries'))
	)
	const progressAtom = liveRead(
		Stream.unwrap(
			Effect.map(Client, call => {
				const held = Option.filter(snapshot.held().progress, Struct.get('dated'))
				const start = Option.getOrElse(held, Function.constant(NO_PROGRESS))
				return call('chapters.progress', {held: Option.map(held, progress => ProgressVersion.make(progress))}).pipe(
					Stream.scan(Function.constant(start), progressWith),
					Stream.drop(1)
				)
			})
		),
		Effect.fnUntraced(function* (generation, progress) {
			// First of all, so a place this progress outdates is never taken for the server's, and no later answer comes before it.
			if (generation === owner.get(snapshot.shell.credentials)) {
				owner.set(unsentAtom, reconciled(owner.get(unsentAtom), progress))
			}
			yield* snapshot.remember(generation, {progress})
			yield* Queue.offer(rounds, undefined)
		})
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) => {
		const key = keyOf(chapter)
		const updates = Stream.unwrap(Effect.map(Client, call => call('chapters.manifest', chapter)))
		const manifestAtom = snapshot.withCopy(
			Atom.setIdleTTL(
				liveRead(updates, (generation, manifest) => {
					if (Predicate.isUndefined(snapshot.device)) return Effect.void
					return snapshot.remember(generation, {revision: manifest})
				}),
				0
			),
			saved => savedManifest(saved, key)
		)
		return Atom.readable(
			get => AsyncResult.map(get(manifestAtom), manifestWithUnsent(get(unsentAtom))),
			refresh => refresh(manifestAtom)
		)
	})
	const chaptersViewAtom = snapshot.withCopy(chaptersAtom, saved => Option.map(saved.catalogue, Struct.get('entries')))
	const progressView = snapshot.withCopy(progressAtom, saved => saved.progress)
	const progressViewAtom = Atom.make(get => {
		const progress = get(progressView)
		const committed = AsyncResult.value(progress)
		return {
			places: pendingPlaces(get(placesAtom), committed),
			progress: AsyncResult.map(progress, shown => withUnsent(shown, stillUnsent(get(unsentAtom), committed)))
		}
	})

	const access = {
		// Writes need an admitted account that is in reach; nothing is written offline.
		active: (generation: number) =>
			generation === owner.get(snapshot.shell.credentials) &&
			!owner.get(snapshot.shell.blocked) &&
			owner.get(snapshot.shell.reachable) &&
			AsyncResult.isSuccess(owner.get(snapshot.shell.account)),
		recheck: snapshot.shell.recheck
	}
	const write = Effect.fnUntraced(function* (update: ReadingSave, active: () => boolean) {
		const context = yield* AtomRegistry.getResult(owner, Client.runtime)
		if (!active()) {
			return yield* AuthError.make({message: 'The account changed', reason: AuthReason.cases.Refused.make({})})
		}
		return yield* Client.pipe(
			Effect.flatMap(call => call('chapters.write', update)),
			Effect.provideContext(context)
		)
	}, writeOutcome)
	const save = progressWrites(owner, access, placesAtom, progressAtom, write)

	// An iPhone keeps every page first and sends it after, so being out of reach or closed loses none.
	const keep = Effect.fnUntraced(function* (request: {generation: number; updates: readonly PlannedSave[]}) {
		if (request.generation !== owner.get(snapshot.shell.credentials) || owner.get(snapshot.shell.blocked)) return
		if (Option.contains(owner.get(snapshot.refusedAtom), request.generation)) return
		const shown = Option.getOrElse(
			AsyncResult.value(owner.get(progressViewAtom).progress),
			Function.constant(NO_PROGRESS)
		)
		const readAt = turnedAt(shown, yield* DateTime.now)
		owner.set(
			unsentAtom,
			Array.reduce(request.updates, owner.get(unsentAtom), (places, update) => recorded(places, update, readAt))
		)
		yield* Queue.offer(rounds, undefined)
	})
	if (Predicate.isNotUndefined(snapshot.device)) {
		const send = unsentWrites(owner, access, unsentAtom, write)
		// The account can answer after the progress does, and only then may anything be sent.
		const reached = Atom.toStream(
			Atom.readable(get => get(snapshot.shell.reachable) && Option.isSome(get(signedInAtom)))
		)
		yield* Stream.merge(Stream.fromQueue(rounds), Stream.changes(reached)).pipe(
			// A new round waits for the write on its way, never for the pause before a retry.
			Stream.switchMap(() =>
				Stream.fromEffectDrain(
					Effect.repeat(Effect.uninterruptible(Effect.suspend(() => send(owner.get(snapshot.shell.credentials)))), {
						schedule: Schedule.min([Schedule.exponential('2 seconds'), Schedule.spaced('1 minute')]),
						times: 10,
						until: (done: boolean) => done
					})
				)
			),
			Stream.runDrain,
			Effect.forkScoped
		)
		yield* Atom.toStream(
			// Read together, so a place is only ever saved for the sign-in it was read under.
			Atom.readable(get => ({
				generation: get(snapshot.shell.credentials),
				unsent: pipe(
					get(unsentAtom),
					HashMap.values,
					Array.fromIterable,
					Array.filter(place => !isSettled(place))
				)
			}))
		).pipe(
			Stream.drop(1),
			// Online, the answer usually comes first and nothing is written.
			Stream.debounce('300 millis'),
			Stream.runForEach(kept => snapshot.remember(kept.generation, {unsent: kept.unsent})),
			Effect.forkScoped
		)
	}

	function isSignedIn(registry: AtomRegistry.AtomRegistry, generation: number) {
		return Option.contains(registry.get(signedInAtom), generation)
	}

	return {
		account: snapshot.shell.account,
		chaptersAtom: chaptersViewAtom,
		credentials: snapshot.shell.credentials,
		liveChaptersAtom: chaptersAtom,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: Predicate.isNotUndefined(snapshot.device),
		offline: snapshot.offlineAtom,
		progressAtom,
		progressViewAtom,
		registerToken: Effect.fnUntraced(function* (token: ApnsToken, bundle: ChapterBundle, generation: number) {
			const registry = yield* AtomRegistry.AtomRegistry
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!isSignedIn(registry, generation)) {
				return yield* AuthError.make({message: 'The account changed', reason: AuthReason.cases.Refused.make({})})
			}
			yield* Client.pipe(
				Effect.flatMap(call => call('push.register', {bundle, kind: 'alert', token: Redacted.make(token)})),
				Effect.provideContext(context),
				Effect.tapError(error => {
					if (Predicate.isTagged(error, 'AuthError') && isDenied(error) && isSignedIn(registry, generation)) {
						snapshot.shell.recheck()
					}
					return Effect.void
				})
			)
		}),
		repair: Effect.fnUntraced(function* (chapter: ChapterIdentity, src: string) {
			const registry = yield* AtomRegistry.AtomRegistry
			yield* Effect.ignore(
				Client.pipe(
					Effect.flatMap(call => call('chapters.repair', {chapter, src})),
					Effect.provideContext(yield* AtomRegistry.getResult(registry, Client.runtime))
				),
				{log: 'Warn', message: 'The dead page report was not sent'}
			)
		}),
		save: Predicate.isUndefined(snapshot.device) ? save : keep,
		signedInAtom
	}
})

// Only the iPhone provides notification taps and APNs device tokens.
export class ChapterTokens extends Context.Service<
	ChapterTokens,
	{
		readonly taps: Stream.Stream<ChapterIdentity>
		readonly tokens: Stream.Stream<{readonly bundle: ChapterBundle; readonly value: unknown}>
	}
>()('@deslop/opm/reads/ChapterTokens') {}

export class OpmReads extends Context.Service<OpmReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/opm/reads/OpmReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

export function watchManifest<M>(
	chapter: ChapterIdentity,
	message: (value: {key: ChapterKey; result: ManifestRead}) => M
) {
	const key = keyOf(chapter)
	return Subscription.make(`manifest:${ChapterIdentity.format(key)}`, [key.series, key.number], () =>
		observeRead(
			OpmReads.useSync(reads => reads.manifestAtom(chapter)),
			result => message({key, result})
		)
	)
}

// Saves each reading intent once, in order, and keeps the ones a dropped connection could not save.
export class Save extends Command.Service<Save>()('Opm/Save', {
	args: {generation: Schema.Natural, readerVisit: Schema.Natural, updates: Schema.Array(PlannedSave)}
}) {
	static readonly layer = this.toLayer(OpmReads.useSync(reads => reads.save))
}

// A cover that failed names its chapter for the next round to read from a live source.
export class RepairChapter extends Command.Service<RepairChapter>()('Opm/RepairChapter', {
	args: {chapter: ChapterIdentity, src: Schema.String}
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* OpmReads
			const registry = yield* AtomRegistry.AtomRegistry
			return args => Effect.provideService(reads.repair(args.chapter, args.src), AtomRegistry.AtomRegistry, registry)
		})
	)
}

export function saveProgress(model: {generation: number; readerVisit: number}, updates: readonly PlannedSave[]) {
	return Command.asNoop(Save.make({generation: model.generation, readerVisit: model.readerVisit, updates}))
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = Save.layer.pipe(Layer.merge(RepairChapter.layer), Layer.provideMerge(OpmReads.layer))

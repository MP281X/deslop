import {
	Struct,
	Equal,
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

import {
	ReadingChapter,
	ChapterEntry,
	ChapterIdentity,
	ChaptersError,
	Manifest,
	ProgressVersion,
	keyOf,
	readingAt
} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {Catalogue, PlannedSave, Progress, catalogueWith, pendingPlaces, progressWith} from '#chapters/shared.ts'
import type {Places, SavedChapters} from '#chapters/shared.ts'
import {NOTHING_SAVED, chapterSnapshot} from '#offline/screen.ts'
import {progressWrites} from '#progress/screen.ts'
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

// The saved copy of a chapter's manifest, at the place the saved progress holds for it.
function savedManifest(saved: SavedChapters, key: ChapterKey) {
	for (const manifest of saved.manifests) {
		if (Equal.equals(manifest.key, key)) {
			if (!Manifest.isAnyOf(['Selected'])(manifest)) return Option.some(manifest)
			return pipe(
				saved.progress,
				Option.match({
					onNone: () => manifest,
					// A chapter without a place there is unread, whatever its page list was saved with.
					onSome: progress => ({
						...manifest,
						chapter: ReadingChapter.make(Struct.assign(manifest.chapter, {reading: readingAt(progress.positions, key)}))
					})
				}),
				Option.some
			)
		}
	}
	return Option.none()
}

const makeReads = Effect.fnUntraced(function* () {
	const snapshot = yield* chapterSnapshot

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
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(
			get(snapshot.shell.credentials),
			() => !get(snapshot.shell.blocked) && AsyncResult.isSuccess(get(snapshot.shell.account))
		)
	)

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
				const held = snapshot.held().progress
				const start = Option.getOrElse(held, Function.constant(NO_PROGRESS))
				return call('chapters.progress', {held: Option.map(held, progress => ProgressVersion.make(progress))}).pipe(
					Stream.scan(Function.constant(start), progressWith),
					Stream.drop(1)
				)
			})
		),
		(generation, progress) => snapshot.remember(generation, {progress})
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) => {
		const key = keyOf(chapter)
		const updates = Stream.unwrap(Effect.map(Client, call => call('chapters.manifest', chapter)))
		return snapshot.withCopy(
			Atom.setIdleTTL(
				liveRead(updates, (generation, manifest) => {
					if (Predicate.isUndefined(snapshot.device)) return Effect.void
					return snapshot.remember(generation, {revision: manifest})
				}),
				0
			),
			saved => savedManifest(saved, key)
		)
	})
	const chaptersViewAtom = snapshot.withCopy(chaptersAtom, saved => Option.map(saved.catalogue, Struct.get('entries')))
	const progressView = snapshot.withCopy(progressAtom, saved => saved.progress)
	const progressViewAtom = Atom.make(get => {
		const progress = get(progressView)
		return {places: pendingPlaces(get(placesAtom), AsyncResult.value(progress)), progress}
	})

	const owner = yield* AtomRegistry.AtomRegistry
	const save = progressWrites(
		owner,
		{
			// Writes need an admitted account that is in reach; nothing is written offline.
			active: generation =>
				generation === owner.get(snapshot.shell.credentials) &&
				!owner.get(snapshot.shell.blocked) &&
				owner.get(snapshot.shell.reachable) &&
				AsyncResult.isSuccess(owner.get(snapshot.shell.account)),
			recheck: snapshot.shell.recheck
		},
		placesAtom,
		progressAtom,
		Effect.fnUntraced(function* (update, active) {
			const context = yield* AtomRegistry.getResult(owner, Client.runtime)
			if (!active()) {
				return yield* AuthError.make({message: 'The account changed', reason: AuthReason.cases.Refused.make({})})
			}
			return yield* Client.pipe(
				Effect.flatMap(call => call('chapters.write', update)),
				Effect.provideContext(context)
			)
		}, writeOutcome)
	)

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
		save,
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

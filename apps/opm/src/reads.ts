import {
	Cause,
	Context,
	Effect,
	HashMap,
	MutableRef,
	Layer,
	Option,
	Order,
	Predicate,
	Redacted,
	Schema,
	Stream,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Subscription} from 'effect/ui'

import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {observeRead} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, isDenied} from '@deslop/runtime/shared/auth'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {
	ChapterEntry,
	ChapterIdentity,
	ChaptersError,
	Manifest,
	ReadingTurn,
	byChapterNumber,
	keyOf
} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {Progress, pendingPlaces, progressWith} from '#chapters/shared.ts'
import type {Places, SavedChapters} from '#chapters/shared.ts'
import {NOTHING_SAVED, chapterSnapshot} from '#offline/screen.ts'
import {progressWrites} from '#progress/screen.ts'
import type {ChapterBundle} from '#push/contract.ts'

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
const reduceChapters = listReducer<ChapterEntry, ChapterKey>(Order.flip(byChapterNumber), keyOf)

// The saved copy of a chapter's manifest, at the place the saved progress holds for it.
function savedManifest(saved: SavedChapters, key: ChapterKey) {
	for (const manifest of saved.manifests) {
		if (manifest.key === key) {
			if (!Manifest.isAnyOf(['Selected'])(manifest)) return Option.some(manifest)
			return Option.some(
				pipe(
					saved.progress,
					Option.flatMap(progress => HashMap.get(progress.positions, key)),
					Option.match({
						onNone: () => manifest,
						onSome: found => ({...manifest, chapter: {...manifest.chapter, reading: Option.some(found.position)}})
					})
				)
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
		return Client.runtime.atom(get => {
			const generation = get(snapshot.shell.credentials)
			if (snapshot.device !== undefined && Option.isNone(get(signedInAtom))) return Stream.never
			return keepValueThroughOutages(
				get,
				source.pipe(
					Stream.tap(value => remember(generation, value)),
					Stream.tapCause(cause => {
						if (generation !== get.once(snapshot.shell.credentials) || !isDeniedCause(cause)) return Effect.void
						get.set(placesAtom, HashMap.empty())
						get.set(snapshot.refusedAtom, Option.some(generation))
						MutableRef.set(snapshot.remembered, {generation, value: NOTHING_SAVED})
						return snapshot.shell.refuseSnapshot(generation)
					})
				),
				reconnectOnDrop
			)
		})
	}

	const chaptersAtom = liveRead(
		foldDeltas(Stream.unwrap(Effect.map(Client, call => call('chapters.events', undefined))), reduceChapters),
		(generation, catalogue) => snapshot.remember(generation, {catalogue})
	)
	const progressAtom = liveRead(
		Stream.unwrap(Effect.map(Client, call => call('chapters.progress', undefined))).pipe(
			Stream.scan(() => ({epoch: '', positions: HashMap.empty(), version: 0}) satisfies Progress, progressWith),
			Stream.drop(1)
		),
		(generation, progress) => snapshot.remember(generation, {progress})
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) => {
		const key = keyOf(chapter)
		const updates = Stream.unwrap(Effect.map(Client, call => call('chapters.manifest', chapter)))
		return snapshot.withCopy(
			Atom.setIdleTTL(
				liveRead(updates, (generation, manifest) => {
					if (snapshot.device === undefined) return Effect.void
					return snapshot.remember(generation, {revision: manifest})
				}),
				0
			),
			saved => savedManifest(saved, key)
		)
	})
	const chaptersViewAtom = snapshot.withCopy(chaptersAtom, saved => saved.catalogue)
	const progressView = snapshot.withCopy(progressAtom, saved => saved.progress)
	const progressViewAtom = Atom.make(get => {
		const progress = get(progressView)
		return {places: pendingPlaces(get(placesAtom), Option.getOrUndefined(AsyncResult.value(progress))), progress}
	})

	const writesAtom = progressWrites(
		snapshot,
		placesAtom,
		progressAtom,
		Effect.fnUntraced(function* (get, update) {
			const context = yield* get.result(Client.runtime)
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
		isSignedIn,
		liveChaptersAtom: chaptersAtom,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: snapshot.device !== undefined,
		offline: snapshot.offlineAtom,
		progressAtom,
		progressViewAtom,
		registerToken: Effect.fnUntraced(function* (token: ApnsToken, bundle: ChapterBundle, generation: number) {
			const registry = yield* AtomRegistry.AtomRegistry
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!isSignedIn(registry, generation)) {
				return yield* AuthError.make({
					cause: Option.none(),
					error: Option.some('access_denied'),
					message: 'The account changed'
				})
			}
			yield* Client.pipe(
				Effect.flatMap(call => call('push.register', {bundle, kind: 'start', token: Redacted.make(token)})),
				Effect.provideContext(context),
				Effect.tapError(error => {
					if (Predicate.isTagged(error, 'AuthError') && isDenied(error) && isSignedIn(registry, generation)) {
						snapshot.shell.recheck()
					}
					return Effect.void
				})
			)
		}),
		reopen: snapshot.reopen,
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
		resumes: snapshot.resumes.bind(snapshot),
		signedInAtom,
		writesAtom
	}
})

// The push-to-start tokens an iPhone reports once Live Activities allow them; the web has none.
export class ChapterTokens extends Context.Service<
	ChapterTokens,
	Stream.Stream<{readonly bundle: ChapterBundle; readonly value: unknown}>
>()('@deslop/opm/reads/ChapterTokens') {}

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

// Saves where a page turn left a reader, in order, and keeps the places a dropped connection could not save.
export class Save extends Command.Service<Save>()('Opm/Save', {
	args: {
		generation: Schema.Natural,
		readerVisit: Schema.Natural,
		resume: Schema.OptionFromOptionalKey(ChapterIdentity),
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

// A chapter whose pages did not arrive asks for its manifest again.
export class RetryManifest extends Command.Service<RetryManifest>()('Opm/RetryManifest', {
	args: {chapter: ChapterIdentity}
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* OpmReads
			const registry = yield* AtomRegistry.AtomRegistry
			return args => Effect.sync(() => registry.refresh(reads.manifestAtom(args.chapter)))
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
	resume: Option.Option<ChapterIdentity>
) {
	return Command.asNoop(Save.make({generation: model.generation, readerVisit: model.readerVisit, resume, updates}))
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = Save.layer.pipe(
	Layer.merge(RepairChapter.layer),
	Layer.merge(RetryCatalogue.layer),
	Layer.merge(RetryManifest.layer),
	Layer.provideMerge(OpmReads.layer)
)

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
	Schema,
	Stream
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Subscription} from 'effect/ui'

import {isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {observeRead} from '@deslop/runtime/client/shell'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {ChapterEntry, ChapterIdentity, ChaptersError, Manifest, keyOf} from '#chapters/contract.ts'
import type {ChapterKey, ReadingSave} from '#chapters/contract.ts'
import {Catalogue, Places, PlannedTurn, catalogueWith, placesOf, savedManifest} from '#chapters/shared.ts'
import {NOTHING_SAVED, chapterSnapshot} from '#offline/screen.ts'
import {unsentWrites} from '#progress/screen.ts'
import {recorded, stillUnsent, turnedAt, withUnsent} from '#progress/shared.ts'
import type {Unsent} from '#progress/shared.ts'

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
export const ProgressRead = AsyncResult.Schema({error: ReadError, success: Places})

const NO_CATALOGUE = Catalogue.make({entries: [], revision: ''})

const makeReads = Effect.fnUntraced(function* () {
	const snapshot = yield* chapterSnapshot
	const owner = yield* AtomRegistry.AtomRegistry

	class Client extends AtomRpc.Service<Client>()('Opm/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: snapshot.shell.protocol
	}) {}

	// What was read here and the server has not shown yet, from the copy reopened at launch on, for as long as the sign-in lasts.
	const keptAtom = Atom.keepAlive(
		Atom.writable<Unsent, Unsent>(
			get => {
				get(snapshot.shell.credentials)
				return HashMap.fromIterable(Array.map(snapshot.held().unsent, save => Tuple.make(save.key, save)))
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

	// Asks for another round of sending what was kept here: a page was read, or the server answers again.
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
						get.set(keptAtom, HashMap.empty())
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
		Stream.unwrap(Effect.map(Client, call => call('chapters.progress', undefined))),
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
	const placesAtom = Atom.map(
		snapshot.withCopy(progressAtom, saved => saved.progress),
		AsyncResult.map(placesOf)
	)
	const unsentAtom = Atom.writable<Unsent, Unsent>(
		get => stillUnsent(get(keptAtom), AsyncResult.value(get(placesAtom))),
		(ctx, next) => ctx.set(keptAtom, next)
	)
	const progressViewAtom = Atom.make(get =>
		AsyncResult.map(get(placesAtom), places => withUnsent(places, get(unsentAtom)))
	)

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

	// Every page is kept first and sent after, so being out of reach loses none.
	const save = Effect.fnUntraced(function* (request: {generation: number; updates: readonly PlannedTurn[]}) {
		if (request.generation !== owner.get(snapshot.shell.credentials) || owner.get(snapshot.shell.blocked)) return
		if (Option.contains(owner.get(snapshot.refusedAtom), request.generation)) return
		const shown = Option.getOrElse(AsyncResult.value(owner.get(progressViewAtom)), () => HashMap.empty())
		const readAt = turnedAt(shown, yield* DateTime.now)
		owner.set(
			unsentAtom,
			Array.reduce(request.updates, owner.get(unsentAtom), (unsent, turn) => recorded(unsent, shown, turn, readAt))
		)
		yield* Queue.offer(rounds, undefined)
	})
	const send = unsentWrites(owner, access, unsentAtom, write)
	const reached = Atom.toStream(Atom.readable(get => get(snapshot.shell.reachable) && Option.isSome(get(signedInAtom))))
	yield* Stream.merge(Stream.fromQueue(rounds), Stream.changes(reached)).pipe(
		// A new round waits for the write on its way, never for the pause before a retry.
		Stream.switchMap(() =>
			Stream.fromEffectDrain(
				Effect.repeat(Effect.uninterruptible(Effect.suspend(() => send(owner.get(snapshot.shell.credentials)))), {
					schedule: Schedule.min([Schedule.exponential('2 seconds'), Schedule.spaced('1 minute')]),
					until: (done: boolean) => done
				})
			)
		),
		Stream.runDrain,
		Effect.forkScoped
	)
	// The copy this device reopens holds them too, so being closed loses none.
	yield* Atom.toStream(
		// Read together, so a place is only ever saved for the sign-in it was read under.
		Atom.readable(get => ({
			generation: get(snapshot.shell.credentials),
			unsent: Array.fromIterable(HashMap.values(get(unsentAtom)))
		}))
	).pipe(
		Stream.drop(1),
		// In reach, the answer usually comes first and nothing is written.
		Stream.switchMap(kept =>
			Stream.fromEffectDrain(
				Effect.delay(
					snapshot.remember(kept.generation, {unsent: kept.unsent}),
					owner.get(snapshot.shell.reachable) ? '300 millis' : 0
				)
			)
		),
		Stream.runDrain,
		Effect.forkScoped
	)

	return {
		account: snapshot.shell.account,
		chaptersAtom: chaptersViewAtom,
		credentials: snapshot.shell.credentials,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: Predicate.isNotUndefined(snapshot.device),
		offline: snapshot.offlineAtom,
		progressAtom,
		progressViewAtom,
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
	args: {generation: Schema.Natural, updates: Schema.Array(PlannedTurn)}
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

export function saveProgress(model: {generation: number}, updates: readonly PlannedTurn[]) {
	return Command.asNoop(Save.make({generation: model.generation, updates}))
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = Save.layer.pipe(Layer.merge(RepairChapter.layer), Layer.provideMerge(OpmReads.layer))

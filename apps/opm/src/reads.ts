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
	Schema,
	Stream
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Subscription} from 'effect/ui'

import {Shell, observeRead} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts.ts'

import {ChapterEntry, ChapterIdentity, ChaptersError, Manifest, keyOf} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {Catalogue, Places, PlannedTurn, placesOf, savedManifest} from '#chapters/shared.ts'
import {NOTHING_SAVED, chapterSnapshot} from '#offline/screen.ts'
import {unsentWrites} from '#progress/screen.ts'
import {givenBack, recorded, stillUnsent, turnedAt, withUnsent} from '#progress/shared.ts'
import type {Unsent} from '#progress/shared.ts'

export const ReadError = Schema.Union([
	AuthError,
	ChaptersError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
export const CatalogueRead = AsyncResult.Schema({error: ReadError, success: Schema.Array(ChapterEntry)})
export type ManifestRead = typeof ManifestRead.Type
export const ManifestRead = AsyncResult.Schema({error: ReadError, success: Manifest})
export const ProgressRead = AsyncResult.Schema({error: ReadError, success: Places})

const NO_CATALOGUE = Catalogue.make({entries: [], revision: ''})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const owner = yield* AtomRegistry.AtomRegistry

	class Client extends AtomRpc.Service<Client>()('Opm/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}
	yield* shell.connect(Client)
	const snapshot = yield* chapterSnapshot

	// What was read here and the server has not shown yet, from the copy reopened at launch on, for as long as the sign-in lasts.
	const keptAtom = Atom.keepAlive(
		Atom.writable<Unsent, Unsent>(
			get => {
				get(shell.credentials)
				return HashMap.fromIterable(Array.map(snapshot.held().unsent, save => Tuple.make(save.key, save)))
			},
			(ctx, next) => ctx.setSelf(next)
		)
	)
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)

	// Asks for another round of sending what was kept here: a page was read, or the server answers again.
	const rounds = yield* Queue.sliding<void>(1)

	const admitted = AtomRegistry.toStream(owner, signedInAtom).pipe(Stream.filter(Option.isSome), Stream.runHead)
	function liveRead<A, E>(
		open: (call: Client['Service']) => Stream.Stream<A, E>,
		remember: (generation: number, value: A) => Effect.Effect<void>
	) {
		return shell.stream(
			Client,
			(call, _, generation) =>
				// Shown at once, and saved once it is known whose it is.
				Stream.tap(
					Stream.suspend(() => open(call)),
					value => admitted.pipe(Effect.andThen(remember(generation, value)), Effect.forkChild)
				),
			(get, generation) => {
				if (generation !== get.once(shell.credentials)) return Effect.void
				get.set(keptAtom, HashMap.empty())
				get.set(snapshot.refusedAtom, Option.some(generation))
				MutableRef.set(snapshot.remembered, {...MutableRef.get(snapshot.remembered), generation, value: NOTHING_SAVED})
				return shell.refuseSnapshot(generation)
			}
		)
	}

	// Each connection opens from what this device already holds, so the server only sends what changed since.
	const chaptersAtom = Atom.map(
		liveRead(
			call => {
				const held = snapshot.held().catalogue
				const start = Option.getOrElse(held, Function.constant(NO_CATALOGUE))
				return call('chapters.events', {held: Option.map(held, Struct.get('revision'))}).pipe(
					Stream.scan(Function.constant(start), (previous, event) =>
						Option.match(event.entries, {
							onNone: Function.constant(previous),
							onSome: entries => Catalogue.make({entries, revision: event.revision})
						})
					),
					Stream.drop(1)
				)
			},
			(generation, catalogue) => snapshot.remember(generation, {catalogue})
		),
		AsyncResult.map(Struct.get('entries'))
	)
	const progressAtom = liveRead(
		call => call('chapters.progress', undefined),
		(generation, progress) => snapshot.remember(generation, {progress})
	)
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) => {
		const key = keyOf(chapter)
		return snapshot.withCopy(
			Atom.setIdleTTL(
				liveRead(
					call => call('chapters.manifest', chapter),
					(generation, manifest) => snapshot.remember(generation, {revision: manifest})
				),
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
		// The server's places are saved only once the account is known, so until then none kept here gives way to them.
		get =>
			Option.isSome(get(signedInAtom)) ? stillUnsent(get(keptAtom), AsyncResult.value(get(placesAtom))) : get(keptAtom),
		(ctx, next) => ctx.set(keptAtom, next)
	)
	const progressViewAtom = Atom.make(get =>
		AsyncResult.map(get(placesAtom), places => withUnsent(places, get(unsentAtom)))
	)

	const access = {
		// Writes need an admitted account that is in reach; nothing is written offline.
		active: (generation: number) =>
			generation === owner.get(shell.credentials) &&
			!owner.get(shell.blocked) &&
			owner.get(shell.reachable) &&
			AsyncResult.isSuccess(owner.get(shell.account)),
		recheck: shell.recheck
	}
	// Every page is kept first and sent after, so being out of reach loses none.
	const save = Effect.fnUntraced(function* (request: {generation: number; updates: readonly PlannedTurn[]}) {
		if (request.generation !== owner.get(shell.credentials) || owner.get(shell.blocked)) return
		if (Option.contains(owner.get(snapshot.refusedAtom), request.generation)) return
		const shown = Option.getOrElse(AsyncResult.value(owner.get(progressViewAtom)), () => HashMap.empty())
		const readAt = turnedAt(shown, yield* DateTime.now)
		owner.set(
			unsentAtom,
			Array.reduce(request.updates, owner.get(unsentAtom), (unsent, turn) => recorded(unsent, shown, turn, readAt))
		)
		yield* Queue.offer(rounds, undefined)
	})
	const send = unsentWrites(owner, access, unsentAtom, (update, active) =>
		shell.ask(Client, call =>
			active() ? call('chapters.write', update) : AuthError.make({message: 'The account changed', reason: 'Refused'})
		)
	)
	yield* Atom.toStream(
		Atom.readable(get => ({
			generation: get(shell.credentials),
			outside: get(shell.outside),
			reader: Option.map(AsyncResult.value(get(shell.account)), Struct.get('id')),
			unsent: get(keptAtom)
		}))
	).pipe(
		Stream.mapAccum(() => ({generation: 0, owner: snapshot.owner, unsent: Option.none()}), givenBack),
		Stream.runForEach(unsent => {
			const generation = owner.get(shell.credentials)
			snapshot.carry(generation)
			owner.update(keptAtom, kept => HashMap.union(unsent, kept))
			// Before the first live read is saved over the copy that holds them.
			return Effect.andThen(
				snapshot.remember(generation, {unsent: Array.fromIterable(HashMap.values(owner.get(unsentAtom)))}),
				Queue.offer(rounds, undefined)
			)
		}),
		Effect.forkScoped
	)
	const reached = Atom.toStream(Atom.readable(get => get(shell.reachable) && Option.isSome(get(signedInAtom))))
	yield* Stream.merge(Stream.fromQueue(rounds), Stream.changes(reached)).pipe(
		// A new round waits for the write on its way, never for the pause before a retry.
		Stream.switchMap(() =>
			Stream.fromEffectDrain(
				Effect.repeat(Effect.uninterruptible(Effect.suspend(() => send(owner.get(shell.credentials)))), {
					schedule: Schedule.min([Schedule.exponential('2 seconds'), Schedule.spaced('1 minute')]),
					until: done => done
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
			// Saved again once let in: without a copy, nothing was before.
			admitted: get(signedInAtom),
			generation: get(shell.credentials),
			unsent: Array.fromIterable(HashMap.values(get(unsentAtom)))
		}))
	).pipe(
		Stream.drop(1),
		// In reach, the answer usually comes first and nothing is written.
		Stream.switchMap(kept =>
			Stream.fromEffectDrain(
				Effect.delay(
					snapshot.remember(kept.generation, {unsent: kept.unsent}),
					owner.get(shell.reachable) ? '300 millis' : 0
				)
			)
		),
		Stream.runDrain,
		Effect.forkScoped
	)

	return {
		account: shell.account,
		chaptersAtom: chaptersViewAtom,
		credentials: shell.credentials,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: snapshot.native,
		offline: snapshot.offlineAtom,
		progressAtom,
		progressViewAtom,
		repair: (chapter: ChapterIdentity, src: string) =>
			Effect.ignore(
				shell.ask(Client, call => call('chapters.repair', {chapter, src})),
				{log: 'Warn', message: 'The dead page report was not sent'}
			),
		save,
		signedInAtom
	}
})

export class OpmReads extends Context.Service<OpmReads>()('@deslop/opm/reads/OpmReads', {make: makeReads()}) {
	static readonly layer = Layer.effect(this, this.make)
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
	static readonly layer = this.toLayer(OpmReads.useSync(reads => args => reads.repair(args.chapter, args.src)))
}

export function saveProgress(model: {generation: number}, updates: readonly PlannedTurn[]) {
	return Command.asNoop(Save.make({generation: model.generation, updates}))
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = Save.layer.pipe(Layer.merge(RepairChapter.layer), Layer.provideMerge(OpmReads.layer))

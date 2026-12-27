import {
	DateTime,
	Array,
	Struct,
	Equal,
	Predicate,
	Queue,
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
import {Command, Subscription, Query, UiRpc} from 'effect/ui'

import {revisions} from '@deslop/runtime/client/live-stream'
import {Shell, observeRead} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts.ts'

import {ChapterEntry, ChapterIdentity, Manifest, keyOf} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {Catalogue, PageDevice, Places, PlannedTurn, SavedChapters, placesOf, savedManifest} from '#chapters/shared.ts'
import {OpmRoute, targetOf} from '#library/screen.ts'
import {progressOutbox} from '#offline/screen.ts'
import {unsentWrites} from '#progress/screen.ts'
import {recorded, stillUnsent, turnedAt, withUnsent} from '#progress/shared.ts'
import type {Unsent} from '#progress/shared.ts'

class Library extends Query.StreamService<Library>()('Opm/Library', {
	error: UiRpc.schemas({group: RpcContracts, tag: 'chapters.events'}).error,
	success: Catalogue
}) {}
class Progress extends Query.StreamService<Progress>()(
	'Opm/Progress',
	UiRpc.schemas({group: RpcContracts, tag: 'chapters.progress'})
) {}
class Pages extends Query.StreamService<Pages>()(
	'Opm/Pages',
	UiRpc.schemas({group: RpcContracts, tag: 'chapters.manifest'})
) {}
export const ReadError = Library.error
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
	const outbox = yield* progressOutbox

	// What was read here and the server has not shown yet, from the copy reopened at launch on, for as long as the sign-in lasts.
	const unsentAtom = Atom.keepAlive(
		Atom.writable<Unsent, Unsent>(
			get => (get(shell.credentials) === 0 ? outbox.initial : HashMap.empty()),
			(ctx, next) => ctx.setSelf(next)
		)
	)
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)

	// Asks for another round of sending what was kept here: a page was read, or the server answers again.
	const rounds = yield* Queue.sliding<void>(1)

	const reopened = MutableRef.make(Option.none<Catalogue>())
	const library = yield* shell.stream(Client, Library, (call, _, generation) =>
		revisions(
			reopened,
			generation,
			request => call('chapters.events', request),
			(before, event) =>
				Option.match(event.entries, {
					onNone: () => Option.getOrElse(before, Function.constant(NO_CATALOGUE)),
					onSome: entries => Catalogue.make({entries, revision: event.revision})
				})
		)
	)
	// A failed send is never evidence that a turn was lost. Ask for the authoritative places before sending anything else.
	const confirmed = MutableRef.make(Option.none<{generation: number; places: Places}>())
	const positions = yield* shell.stream(Client, Progress, (call, _, generation) =>
		Stream.tap(
			call('chapters.progress', undefined),
			Effect.fnUntraced(function* (progress) {
				MutableRef.set(confirmed, Option.some({generation, places: placesOf(progress)}))
				yield* Queue.offer(rounds, undefined)
			})
		)
	)
	const catalogueAtom = library({})
	const progressAtom = positions({})
	const pagesFor = yield* shell.stream(Client, Pages, (call, chapter) => call('chapters.manifest', chapter))
	const liveAtoms = Atom.family((chapter: ChapterIdentity) => pagesFor(chapter))
	const saved = yield* deviceView(shell, SavedChapters, OpmRoute, (read, route, previous) => {
		const catalogue = read(catalogueAtom)
		const progress = read(progressAtom)
		const chapter = targetOf(route)
		const manifest = Predicate.isUndefined(chapter) ? Option.none() : read(liveAtoms(chapter))
		if (!outbox.loaded() || (Option.isNone(catalogue) && Option.isNone(progress) && Option.isNone(manifest))) {
			return Option.none()
		}
		const pages = Option.match(previous, {onNone: Array.empty<Manifest>, onSome: Struct.get('manifests')})
		return Option.some(
			SavedChapters.make({
				catalogue: Option.orElse(catalogue, () => Option.flatMap(previous, Struct.get('catalogue'))),
				manifests: Option.match(manifest, {
					onNone: Function.constant(pages),
					onSome: shown => Array.take([shown, ...Array.filter(pages, item => !Equal.equals(item.key, shown.key))], 24)
				}),
				progress: Option.orElse(progress, () => Option.flatMap(previous, Struct.get('progress')))
			})
		)
	})
	MutableRef.set(reopened, Option.flatMap(saved.reopened, Struct.get('catalogue')))
	const manifestAtoms = Atom.family((chapter: ChapterIdentity) =>
		saved.read(liveAtoms(chapter), copy => savedManifest(copy, keyOf(chapter)))
	)
	const chaptersViewAtom = Atom.map(
		saved.read(catalogueAtom, Struct.get('catalogue')),
		AsyncResult.map(Struct.get('entries'))
	)
	const placesAtom = Atom.map(saved.read(progressAtom, Struct.get('progress')), AsyncResult.map(placesOf))
	const progressViewAtom = Atom.make(get =>
		AsyncResult.map(get(placesAtom), places => withUnsent(places, get(unsentAtom)))
	)

	const access = {
		// Writes need an admitted account that is in reach; nothing is written offline.
		active: (generation: number) =>
			generation === owner.get(shell.credentials) &&
			!owner.get(shell.blocked) &&
			owner.get(shell.reachable) &&
			Option.exists(MutableRef.get(confirmed), value => value.generation === generation) &&
			AsyncResult.isSuccess(owner.get(shell.account)),
		recheck: shell.recheck
	}
	// Every page is kept first and sent after, so being out of reach loses none.
	const save = Effect.fnUntraced(function* (request: {generation: number; updates: readonly PlannedTurn[]}) {
		if (request.generation !== owner.get(shell.credentials) || owner.get(shell.blocked)) return
		const shown = Option.getOrElse(AsyncResult.value(owner.get(progressViewAtom)), () => HashMap.empty())
		const readAt = turnedAt(shown, yield* DateTime.now)
		owner.set(
			unsentAtom,
			Array.reduce(request.updates, owner.get(unsentAtom), (unsent, turn) => recorded(unsent, shown, turn, readAt))
		)
	})
	const send = unsentWrites(owner, access, unsentAtom, (update, active) =>
		shell.write(Client, call =>
			active()
				? call('chapters.write', update)
				: AuthError.make({message: 'The account changed', reason: 'Unavailable'})
		)
	)
	yield* Atom.toStream(Atom.readable(get => ({generation: get(shell.credentials), unsent: get(unsentAtom)}))).pipe(
		Stream.changes,
		Stream.drop(1),
		Stream.runForEach(
			Effect.fnUntraced(function* (next) {
				const recovered = yield* outbox.save(next.generation, next.unsent).pipe(
					Effect.tapError(error => Effect.logWarning('Could not save reading progress', error)),
					Effect.option
				)
				if (
					Option.isSome(recovered) &&
					!HashMap.isEmpty(recovered.value) &&
					next.generation === owner.get(shell.credentials)
				) {
					owner.set(unsentAtom, HashMap.union(recovered.value, owner.get(unsentAtom)))
				}
				yield* Queue.offer(rounds, undefined)
			})
		),
		Effect.forkScoped
	)
	const reached = Atom.toStream(Atom.readable(get => get(shell.reachable) && Option.isSome(get(signedInAtom))))
	yield* Stream.merge(Stream.fromQueue(rounds), Stream.changes(reached)).pipe(
		Stream.runForEach(
			Effect.fnUntraced(function* () {
				const generation = owner.get(shell.credentials)
				const answer = Option.getOrUndefined(MutableRef.get(confirmed))
				if (!access.active(generation) || Predicate.isUndefined(answer)) return
				// A fresh stream can confirm a write even before the presentation atom updates.
				owner.update(unsentAtom, kept => stillUnsent(kept, Option.some(answer.places)))
				if (yield* send(generation)) return
				MutableRef.set(confirmed, Option.none())
				yield* Effect.sleep('2 seconds')
				if (generation === owner.get(shell.credentials)) owner.refresh(progressAtom)
			})
		),
		Effect.forkScoped
	)
	return {
		account: shell.account,
		chaptersAtom: chaptersViewAtom,
		credentials: shell.credentials,
		manifestAtom: (chapter: ChapterIdentity) => manifestAtoms(ChapterIdentity.make(chapter)),
		native: Option.isSome(yield* Effect.serviceOption(PageDevice)),
		offline: Atom.readable(
			get => Option.isSome(saved.reopened) && get(shell.canReopen) && !AsyncResult.isSuccess(get(shell.account))
		),
		progressAtom,
		progressViewAtom,
		repair: (chapter: ChapterIdentity, src: string) =>
			Effect.ignore(
				shell.write(Client, call => call('chapters.repair', {chapter, src})),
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

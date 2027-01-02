import {
	DateTime,
	Array,
	Struct,
	Equal,
	Predicate,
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
import {Command, Query, UiRpc} from 'effect/ui'

import {revisions} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView, savedRead} from '@deslop/runtime/client/snapshot'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts.ts'

import {ChapterEntry, ChapterIdentity, ChaptersError, Manifest, keyOf} from '#chapters/contract.ts'
import type {ProgressPoint} from '#chapters/contract.ts'
import {Catalogue, PageDevice, Places, PlannedTurn, SavedChapters, placesOf, savedManifest} from '#chapters/shared.ts'
import {OpmRoute, targetOf} from '#library/screen.ts'
import {denied, progressOutbox} from '#offline/screen.ts'
import {recorded, received, sent} from '#progress/shared.ts'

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

	yield* outbox.change(owner.get(shell.credentials), Function.identity)

	const reopened = MutableRef.make(Option.none<Catalogue>())
	const library = yield* shell.stream(Client, Library, (call, _, generation, latest) =>
		revisions(
			reopened,
			{generation, latest},
			request => call('chapters.events', request),
			(before, event) =>
				Option.match(event.entries, {
					onNone: () => Option.getOrElse(before, Function.constant(NO_CATALOGUE)),
					onSome: entries => Catalogue.make({entries, revision: event.revision})
				})
		)
	)
	const positions = yield* shell.stream(Client, Progress, (call, _, generation) =>
		Stream.tap(call('chapters.progress', undefined), points => outbox.change(generation, received(points)))
	)
	const catalogueAtom = library({})
	const progressAtom = positions({})
	yield* Atom.toStream(shell.looksAtom).pipe(
		Stream.drop(1),
		Stream.runForEach(() => {
			if (AsyncResult.isSuccess(owner.get(outbox.ledgerAtom))) return Effect.void
			const live = owner.get(progressAtom)
			return outbox.change(
				owner.get(shell.credentials),
				AsyncResult.isSuccess(live) ? received(live.value) : Function.identity
			)
		}),
		Effect.forkScoped
	)
	const pagesFor = yield* shell.stream(Client, Pages, (call, chapter) => call('chapters.manifest', chapter))
	const liveAtoms = Atom.family((chapter: ChapterIdentity) => pagesFor(chapter))
	const loadedAtom = Atom.map(outbox.ledgerAtom, AsyncResult.map(Function.constTrue))
	const saved = yield* deviceView(shell, {routes: OpmRoute, schema: SavedChapters}, (read, route, previous) => {
		const catalogue = read(catalogueAtom)
		const chapter = targetOf(route)
		const manifest = Predicate.isUndefined(chapter) ? Option.none() : read(liveAtoms(chapter))
		if (Option.isNone(read(loadedAtom)) || (Option.isNone(catalogue) && Option.isNone(manifest))) {
			return Option.none()
		}
		const pages = Option.match(previous, {onNone: Array.empty<Manifest>, onSome: Struct.get('manifests')})
		return Option.some(
			SavedChapters.make({
				catalogue: Option.orElse(catalogue, () => Option.flatMap(previous, Struct.get('catalogue'))),
				manifests: Option.match(manifest, {
					onNone: Function.constant(pages),
					onSome: shown => Array.take([shown, ...Array.filter(pages, item => !Equal.equals(item.key, shown.key))], 24)
				})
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
	const progressViewAtom = Atom.readable(get => {
		const progress = get(progressAtom)
		const ledger = get(outbox.ledgerAtom)
		if (denied(progress) || !get(shell.canReopen)) return AsyncResult.map(progress, placesOf)
		if (!AsyncResult.isSuccess(ledger)) return AsyncResult.map(ledger, value => placesOf(value.places))
		// Until the first server answer, a missing chapter may already have a place on the server.
		if (!ledger.value.fetched) {
			if (AsyncResult.isInitial(progress) && !get(shell.reachable)) {
				return AsyncResult.fail(ChaptersError.make({message: 'Connect to load your reading places.'}))
			}
			return AsyncResult.map(progress, placesOf)
		}
		const places = placesOf(ledger.value.places)
		if (AsyncResult.isSuccess(progress)) return AsyncResult.success(places)
		// Nothing is said of the ones kept here while the first answer is on its way.
		return savedRead(places, DateTime.makeUnsafe(ledger.timestamp), {
			live: progress,
			waiting: AsyncResult.isInitial(progress) && get(shell.reachable)
		})
	})

	const save = Effect.fnUntraced(function* (request: {generation: number; turn: PlannedTurn}) {
		const now = yield* DateTime.now
		yield* outbox.change(request.generation, ledger => recorded(ledger, request.turn, now))
	})

	// The disk ledger is the queue. A broken chapter must not hold up the others.
	const pendingAtom = Atom.readable(get => {
		const ledger = get(outbox.ledgerAtom)
		if (
			!AsyncResult.isSuccess(ledger) ||
			get(shell.blocked) ||
			!get(shell.reachable) ||
			!AsyncResult.isSuccess(get(shell.account))
		) {
			return []
		}
		const places = placesOf(ledger.value.places)
		return Array.getSomes(Array.map(ledger.value.pending, key => HashMap.get(places, key)))
	})
	const send = Effect.fnUntraced(function* (point: ProgressPoint) {
		// Another turn or another account came while the points before it were sent.
		if (!Array.some(owner.get(pendingAtom), kept => kept === point)) return
		const generation = owner.get(shell.credentials)
		yield* shell.write(Client, call => call('chapters.write', point))
		yield* outbox.change(generation, ledger => sent(ledger, point))
	})
	const drain = Effect.fnUntraced(function* () {
		while (Array.isReadonlyArrayNonEmpty(owner.get(pendingAtom))) {
			const results = yield* Effect.forEach(owner.get(pendingAtom), point => Effect.isSuccess(send(point)), {
				concurrency: 1
			})
			if (Array.contains(results, false)) yield* Effect.sleep('2 seconds')
		}
	})
	yield* Atom.toStream(pendingAtom).pipe(
		Stream.map(Array.isReadonlyArrayNonEmpty),
		Stream.changes,
		Stream.runForEach(drain),
		Effect.forkScoped
	)
	return {
		chaptersAtom: chaptersViewAtom,
		looksAtom: shell.looksAtom,
		manifestAtom: manifestAtoms,
		native: Option.isSome(yield* Effect.serviceOption(PageDevice)),
		progressAtom: progressViewAtom,
		repair: (chapter: ChapterIdentity, src: string) =>
			Effect.ignore(
				shell.write(Client, call => call('chapters.repair', {chapter, src})),
				{log: 'Warn', message: 'The dead page report was not sent'}
			),
		save
	}
})

export class OpmReads extends Context.Service<OpmReads>()('@deslop/opm/reads/OpmReads', {make: makeReads()}) {
	static readonly layer = Layer.effect(this, this.make)
}

// Saves each reading intent once, in order, and keeps the ones a dropped connection could not save.
export class Save extends Command.Service<Save>()('Opm/Save', {args: {generation: Schema.Natural, turn: PlannedTurn}}) {
	static readonly layer = this.toLayer(OpmReads.useSync(reads => reads.save))
}

// A cover that failed names its chapter for the next round to read from a live source.
export class RepairChapter extends Command.Service<RepairChapter>()('Opm/RepairChapter', {
	args: {chapter: ChapterIdentity, src: Schema.String}
}) {
	static readonly layer = this.toLayer(OpmReads.useSync(reads => args => reads.repair(args.chapter, args.src)))
}

// OPM's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerOpm = Save.layer.pipe(Layer.merge(RepairChapter.layer), Layer.provideMerge(OpmReads.layer))

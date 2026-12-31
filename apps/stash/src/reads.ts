import {
	Array,
	Context,
	Effect,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Query, UiRpc} from 'effect/ui'

import {isLive, revisions} from '@deslop/runtime/client/live-stream'
import {WriteError} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {NoteId, NotePage, NoteTile, NotesError, NotesRpcs, TagMark} from '#notes/contract.ts'

// How many notes open offline, so that their copy stays inside what a device saves.
const OFFLINE_NOTES = 1000
// How many characters of what they say, a third of what a device saves.
const OFFLINE_PAGES = 500_000

// A save the share extension queued, named by the file it waits in.
export type ShareId = typeof ShareId.Type
export const ShareId = Schema.String.pipe(Schema.brand('ShareId'))

// A save the share extension sent that Stash hasn’t taken yet: still with its background upload, or couldn’t be taken and is sent again each minute until it is or is deleted; one Stash refused for good says why and waits to be deleted.
export class Refused extends Schema.Class<Refused, {readonly brand: unique symbol}>('stash/Refused')({
	id: ShareId,
	// When it was shared.
	queuedAt: Schema.DateTimeUtcFromString,
	refusal: Schema.OptionFromOptionalKey(Schema.String),
	sending: Schema.OptionFromOptionalKey(Schema.Literal('true')),
	text: Schema.String
}) {}

// The notes, the revision that names them and every tag.
export class List extends Schema.Class<List, {readonly brand: unique symbol}>('stash/List')({
	notes: Schema.Array(NoteTile),
	revision: Schema.String,
	tags: Schema.Array(TagMark)
}) {}

// How many of the newest notes are kept before they are opened; the rest of the room goes to those opened last.
const OFFLINE_NEWEST = 100

// What a note says, got before it was opened, and the note as it then was.
export type Gathered = {readonly page: NotePage; readonly tile: NoteTile}

// All got since the sign-in in use.
type Ahead = {readonly generation: number; readonly items: readonly Gathered[]}

function joined(before: Ahead, found: Ahead) {
	return before.generation === found.generation ? {...found, items: [...before.items, ...found.items]} : found
}

// What a page takes of them.
function sizeOf(page: NotePage) {
	return page.note.length + Record.size(page.shapes) * 32
}

// What a device keeps: the list, and what the newest notes and those opened last say.
export class Copy extends Schema.Class<Copy, {readonly brand: unique symbol}>('stash/Copy')({
	list: List,
	pages: Schema.Record(NoteId, NotePage)
}) {
	static next(
		previous: Option.Option<Copy>,
		list: List,
		read: {readonly gathered: readonly Gathered[]; readonly opened: Record.ReadonlyRecord<string, NotePage>}
	) {
		const notes = Array.take(list.notes, OFFLINE_NOTES)
		const listed = HashSet.fromIterable<string>(Array.map(notes, Struct.get('id')))
		// What a note said before it changed is asked again.
		const same = HashSet.fromIterable(notes)
		const gathered = pipe(
			read.gathered,
			Array.filter(item => HashSet.has(same, item.tile)),
			Array.map(item => Tuple.make(item.tile.id, item.page)),
			Record.fromEntries
		)
		const changed = pipe(
			Option.match(previous, {onNone: Array.empty<NoteTile>, onSome: copy => copy.list.notes}),
			Array.filter(tile => !HashSet.has(same, tile)),
			Array.map(Struct.get('id'))
		)
		const kept = Option.match(previous, {
			onNone: Record.empty<string, NotePage>,
			onSome: copy => Struct.omit(copy.pages, changed)
		})
		return Copy.make({
			list: List.make({...Struct.pick(list, ['revision', 'tags']), notes}),
			pages: pipe(
				// The opened one stands first with what it says now.
				{...read.opened, ...gathered, ...kept, ...gathered, ...read.opened},
				Record.toEntries,
				Array.filter(entry => HashSet.has(listed, entry[0])),
				Array.mapAccum(0, (used, entry) => {
					const size = used + sizeOf(entry[1])
					return size <= OFFLINE_PAGES ? [size, Option.some(entry)] : [used, Option.none<typeof entry>()]
				}),
				Tuple.get(1),
				Array.getSomes,
				Record.fromEntries
			)
		})
	}

	// The newest notes whose words this copy lacks, while those before them leave room: one that did not fit is not asked for again.
	static missing(this: void, copy: Copy) {
		return pipe(
			Array.take(copy.list.notes, OFFLINE_NEWEST),
			Array.mapAccum(0, (before, tile) => {
				const page = Record.get(copy.pages, tile.id)
				const used = before + Option.match(page, {onNone: Function.constant(0), onSome: sizeOf})
				const isMissing = Option.isNone(page) && tile.status === 'ready' && before < OFFLINE_PAGES * 0.9
				return [used, Option.liftPredicate(tile, () => isMissing)]
			}),
			Tuple.get(1),
			Array.getSomes
		)
	}
}

export class Notes extends Query.StreamService<Notes>()('Stash/Notes', {
	error: UiRpc.schemas({group: NotesRpcs, tag: 'notes.events'}).error,
	success: List
}) {}
export class Page extends Query.StreamService<Page>()(
	'Stash/Page',
	UiRpc.schemas({group: NotesRpcs, tag: 'notes.page'})
) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	// What this launch reopened, while it is a whole list.
	const reopened = MutableRef.make(Option.none<List>())
	// The list outlives a dropped connection and the app: opened again, it says which one it holds. Another account starts over.
	const listing = yield* shell.stream(Client, Notes, (call, _, generation) =>
		revisions(
			reopened,
			generation,
			request => call('notes.events', request),
			(before, event) => {
				const notes = Option.match(before, {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
				return List.make({
					notes: Option.getOrElse(event.notes, Function.constant(notes)),
					...Struct.pick(event, ['revision', 'tags'])
				})
			}
		)
	)
	yield* shell.connect(Client)
	const list = listing({})
	const detail = yield* shell.stream(Client, Page, (call, args) => call('notes.page', args))
	const pageAtoms = Atom.family((id: NoteId) => detail({id}))
	// Kept once the save has opened, whose motion a write would hold up.
	const settledAtoms = Atom.family((id: NoteId) => Atom.debounce(pageAtoms(id), '2 seconds'))
	const gatheredAtom = Atom.keepAlive(Atom.make<Ahead>({generation: 0, items: []}))
	// Those of the account signed in now.
	const aheadAtom = Atom.readable(get => {
		const found = get(gatheredAtom)
		return AsyncResult.success(found.generation === get(shell.credentials) ? found.items : [])
	})
	// What this device shows offline: the newest notes, their pictures kept apart from them, and what they say.
	const saved = yield* deviceView(shell, Copy, WallRoute, (read, route, previous) => {
		const id = Option.getOrUndefined(Option.flatMap(route.search.tile, Schema.decodeUnknownOption(NoteId)))
		const page = Predicate.isUndefined(id) ? Option.none() : read(settledAtoms(id))
		const opened = Predicate.isUndefined(id) || Option.isNone(page) ? {} : {[id]: page.value}
		const gathered = Option.getOrElse(read(aheadAtom), Array.empty<Gathered>)
		return Option.map(read(list), whole => Copy.next(previous, whole, {gathered, opened}))
	})
	MutableRef.set(
		reopened,
		pipe(
			saved.reopened,
			Option.map(Struct.get('list')),
			Option.filter(found => found.notes.length < OFFLINE_NOTES)
		)
	)

	const ahead = Effect.fnUntraced(function* (tile: NoteTile) {
		const page = yield* shell.ask(Client, call => Stream.runHead(call('notes.page', {id: tile.id})))
		return Option.isSome(page) ? [{page: page.value, tile}] : []
	})
	// Gets what the newest notes say before they are opened, a few at a time, so that one opens at once on a slow connection or none.
	const gather = Stream.suspend(() => {
		const generation = registry.get(shell.credentials)
		return pipe(
			registry.get(saved.kept),
			Option.match({onNone: Array.empty<NoteTile>, onSome: Copy.missing}),
			Stream.fromIterable,
			// One that did not come is looked for again after the next answer of the list.
			Stream.mapEffect(
				tile =>
					pipe(
						ahead(tile),
						Effect.timeout('10 seconds'),
						Effect.tapError(Effect.logDebug),
						Effect.option,
						Effect.map(Option.getOrElse(Array.empty<Gathered>))
					),
				{concurrency: 4, unordered: true}
			),
			Stream.flattenIterable,
			// Each write of the copy is of all of it.
			Stream.groupedWithin(25, '2 seconds'),
			Stream.map(items => ({generation, items}))
		)
	})
	yield* pipe(
		Atom.toStream(list),
		Stream.filter(isLive),
		// Whoever opens the app comes first.
		Stream.debounce('3 seconds'),
		Stream.switchMap(() => gather),
		Stream.runForEach(found =>
			Effect.sync(() => {
				registry.set(gatheredAtom, joined(registry.get(gatheredAtom), found))
			})
		),
		Effect.forkScoped
	)

	return {
		capture: (id: NoteId, text: string) => shell.write(Client, call => call('notes.capture', {id, text})),
		notes: saved.read(list, copy => Option.some(copy.list)),
		page: Atom.family((id: NoteId) => saved.read(pageAtoms(id), copy => Record.get(copy.pages, id))),
		remove: (id: NoteId) => shell.write(Client, call => call('notes.remove', {id})),
		retry: (id: NoteId) => shell.write(Client, call => call('notes.retry', {id}))
	}
})

export class StashReads extends Context.Service<StashReads>()('@deslop/stash/reads/StashReads', {make: makeReads()}) {
	static readonly layer = Layer.effect(this, this.make)
}

// What each host does on its own: take a drop, and hand over, resend or drop the saves the share extension queued.
export class Device extends Context.Service<
	Device,
	{
		readonly activation: Stream.Stream<void>
		// Lets go of a queued save Stash has not taken, so it is never sent again.
		readonly discardShare: (id: ShareId) => Effect.Effect<void, NotesError>
		readonly drop: (available: boolean) => Stream.Stream<string>
		// The saves Stash refused or couldn’t take, after the ones it took are let go.
		readonly settleShares: Effect.Effect<readonly Refused[], NotesError>
	}
>()('@deslop/stash/reads/Device') {}

export const activated = Stream.unwrap(Effect.map(Device, Struct.get('activation')))

export function dropped(options: {available: boolean}) {
	return Stream.unwrap(Effect.map(Device, device => device.drop(options.available)))
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	Capture: {at: Schema.DateTimeUtcFromMillis, id: NoteId, link: Schema.String},
	Delete: {id: NoteId},
	Discard: {id: ShareId},
	Retry: {id: NoteId}
})

// Runs what the person asked; a capture answers with the save it found or made.
export class Run extends Command.Service<Run>()('Stash/Run', {
	args: {action: Action},
	error: Schema.Union([AuthError, NotesError, WriteError]),
	success: Schema.Option(NoteId)
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const device = yield* Device
			const reads = yield* StashReads
			return request =>
				Action.match(request.action, {
					Capture: input => Effect.asSome(reads.capture(input.id, input.link)),
					Delete: input => Effect.as(reads.remove(input.id), Option.none()),
					// The phone may be sending it at this very moment, so Stash is told too, without waiting for its answer.
					Discard: input =>
						pipe(
							reads.remove(NoteId.make(input.id)),
							Effect.ignore({log: 'Warn', message: 'Stash was not told of a deleted share'}),
							Effect.forkDetach,
							Effect.andThen(device.discardShare(input.id)),
							Effect.as(Option.none())
						),
					Retry: input => Effect.as(reads.retry(input.id), Option.none())
				})
		})
	)
}

// The saves the share extension queued: the outstanding ones keep their original capture ids. None when the queue could not be read, so the last look stands.
export class Settle extends Command.Service<Settle>()('Stash/Settle', {
	args: {},
	success: Schema.Option(Schema.Array(Refused))
}) {
	static readonly layer = this.toLayer(
		Effect.map(Device, device =>
			Function.constant(
				// A failed hand-over leaves every save queued for the next look.
				device.settleShares.pipe(
					Effect.tapError(error => Effect.logWarning('Queued shares could not be settled', error)),
					Effect.option
				)
			)
		)
	)
}

export const layerStash = Layer.provideMerge(Layer.merge(Run.layer, Settle.layer), StashReads.layer)

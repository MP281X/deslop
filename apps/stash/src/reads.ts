import {
	Array,
	Context,
	Effect,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Number,
	Option,
	Record,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Query, Router, UiRpc} from 'effect/ui'

import {isLive, revisions} from '@deslop/runtime/client/live-stream'
import {WriteError} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {NoteId, NotePage, NoteTile, NotesError, NotesRpcs, TagMark} from '#notes/contract.ts'

// How many of the newest notes a device lists offline, beside those opened last.
const OFFLINE_NOTES = 1000
// How many of the notes opened last keep their words, and how many of the newest get them before they are opened.
const OFFLINE_OPENED = 20
const OFFLINE_NEWEST = 100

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

// What a note says, asked for after the list had the note as it is here: never older than it.
export type Gathered = {readonly page: NotePage; readonly tile: NoteTile}

export type Wanted = {readonly gathered: readonly Gathered[]; readonly opened: Option.Option<NoteId>}

// All got since the sign-in in use.
type Ahead = {readonly generation: number; readonly items: Record.ReadonlyRecord<string, Gathered>}

function joined(before: Ahead, found: {readonly generation: number; readonly items: readonly Gathered[]}) {
	const items = Record.fromIterableWith(found.items, item => Tuple.make(item.tile.id, item))
	return {...found, items: before.generation === found.generation ? {...before.items, ...items} : items}
}

// Only a whole list has its revision, so the server sends all to a device that holds less.
function listOf(list: List, notes: readonly NoteTile[]) {
	return List.make({notes, revision: notes.length === list.notes.length ? list.revision : '', tags: list.tags})
}

// How many of them stay once the last ones have made the stored text that much shorter, and how much is still too much.
function shed<A>(excess: number, items: readonly A[], schema: Schema.Codec<A, unknown>) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- Measure what is stored, escapes included, of values already decoded.
	const textOf = Schema.encodeSync(Schema.fromJsonString(schema))
	return Array.reduceRight(items, {excess, stay: items.length}, (left, item) =>
		left.excess > 0 ? {excess: left.excess - textOf(item).length, stay: Number.decrement(left.stay)} : left
	)
}

// What a device keeps: the newest notes, and what the open one, those opened last and the newest of all say.
export class Copy extends Schema.Class<Copy, {readonly brand: unique symbol}>('stash/Copy')({
	list: List,
	// The notes opened last, latest first.
	opened: Schema.Array(NoteId),
	// The first to go stand last.
	pages: Schema.Record(NoteId, NotePage)
}) {
	static next(previous: Option.Option<Copy>, list: List, read: Wanted) {
		const listed = HashSet.fromIterable(Array.map(list.notes, Struct.get('id')))
		const opened = pipe(
			Option.match(previous, {onNone: Array.empty<NoteId>, onSome: Struct.get('opened')}),
			Array.prependAll(Option.toArray(read.opened)),
			Array.dedupe,
			// A link to a note that is gone takes no other's place.
			Array.filter(id => HashSet.has(listed, id)),
			Array.take(OFFLINE_OPENED)
		)
		const reopens = HashSet.fromIterable(opened)
		const notes = Array.filter(list.notes, (tile, at) => at < OFFLINE_NOTES || HashSet.has(reopens, tile.id))
		// What a note said before it changed is asked again.
		const same = HashSet.fromIterable(notes)
		const changed = pipe(
			Option.match(previous, {onNone: Array.empty<NoteTile>, onSome: copy => copy.list.notes}),
			Array.filter(tile => !HashSet.has(same, tile)),
			Array.map(Struct.get('id'))
		)
		const pages: Record.ReadonlyRecord<string, NotePage> = {
			...Option.match(previous, {
				onNone: Record.empty<string, NotePage>,
				onSome: copy => Struct.omit(copy.pages, changed)
			}),
			...pipe(
				read.gathered,
				Array.filter(item => HashSet.has(same, item.tile)),
				Array.map(item => Tuple.make(item.tile.id, item.page)),
				Record.fromEntries
			)
		}
		return Copy.make({
			list: listOf(list, notes),
			opened,
			pages: pipe(
				[...opened, ...pipe(notes, Array.take(OFFLINE_NEWEST), Array.map(Struct.get('id')))],
				Array.dedupe,
				Array.map(id => Option.all([Option.some(id), Record.get(pages, id)])),
				Array.getSomes,
				Record.fromEntries
			)
		})
	}

	// The oldest words go first, and the oldest notes only once none are left.
	static smaller(this: void, copy: Copy, excess: number) {
		const pages = shed(excess, Record.values(copy.pages), NotePage)
		const notes = shed(pages.excess, copy.list.notes, NoteTile)
		return Copy.make({
			list: listOf(copy.list, Array.take(copy.list.notes, notes.stay)),
			opened: copy.opened,
			pages: pipe(copy.pages, Record.toEntries, Array.take(pages.stay), Record.fromEntries)
		})
	}

	// The notes opened last and the newest ones whose words this copy lacks.
	static missing(this: void, copy: Copy) {
		const tiles = Record.fromIterableBy(copy.list.notes, Struct.get('id'))
		return pipe(
			copy.opened,
			Array.map(id => Record.get(tiles, id)),
			Array.getSomes,
			Array.appendAll(Array.take(copy.list.notes, OFFLINE_NEWEST)),
			Array.dedupe,
			Array.filter(tile => tile.status === 'ready' && !Record.has(copy.pages, tile.id))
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
	const router = yield* Router.Router

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	// What this launch reopened.
	const reopened = MutableRef.make(Option.none<List>())
	// The list outlives a dropped connection and the app: opened again, it says which one it holds. Another account starts over.
	const listing = yield* shell.stream(Client, Notes, (call, _, generation, latest) =>
		revisions(
			reopened,
			{generation, latest},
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
	const openedAtom = Atom.make(
		Stream.map(router.changes, location =>
			pipe(
				WallRoute.parse(location.url),
				Option.flatMap(route => route.search.tile),
				Option.flatMap(Schema.decodeUnknownOption(NoteId))
			)
		)
	)
	const gatheredAtom = Atom.keepAlive(Atom.make<Ahead>({generation: 0, items: {}}))
	const aheadAtom = Atom.readable(get => {
		const found = get(gatheredAtom)
		return AsyncResult.success({
			// Those of the account signed in now.
			gathered: found.generation === get(shell.credentials) ? Record.values(found.items) : [],
			opened: Option.flatten(AsyncResult.value(get(openedAtom)))
		})
	})
	// What this device shows offline: the newest notes, their pictures kept apart from them, and what they say.
	const saved = yield* deviceView(
		shell,
		{routes: WallRoute, schema: Copy, smaller: Copy.smaller},
		(read, _, previous) => {
			const whole = read(list)
			const wanted = read(aheadAtom)
			const opened = Option.flatMap(wanted, Struct.get('opened'))
			const tile = pipe(
				Option.toArray(whole),
				Array.flatMap(Struct.get('notes')),
				Array.findFirst(note => note.status === 'ready' && Option.contains(opened, note.id))
			)
			// What is being read is kept as it comes, whoever leaves the next moment.
			const reading = Option.toArray(Option.all({page: Option.flatMap(tile, note => read(pageAtoms(note.id))), tile}))
			return Option.zipWith(whole, wanted, (found, looked) =>
				Copy.next(previous, found, {...looked, gathered: [...looked.gathered, ...reading]})
			)
		}
	)
	MutableRef.set(reopened, Option.map(saved.reopened, Struct.get('list')))
	const ahead = Effect.fnUntraced(function* (tile: NoteTile, generation: number) {
		// What was wanted for one account is never asked as the next.
		if (generation !== registry.get(shell.credentials)) return Array.empty<Gathered>()
		const page = yield* shell.ask(Client, call => Stream.runHead(call('notes.page', {id: tile.id})))
		if (Option.isNone(page)) return Array.empty<Gathered>()
		return [{page: page.value, tile}]
	})
	// Gets what the open note and the newest ones say, a few at a time, so that each opens at once on a slow connection or none.
	const gather = Stream.unwrap(
		Effect.sync(() => {
			const generation = registry.get(shell.credentials)
			return pipe(
				Option.map(registry.get(saved.kept), Copy.missing),
				Option.getOrElse(Array.empty<NoteTile>),
				Stream.fromIterable,
				// One that did not come is looked for again after the next answer of the list.
				Stream.mapEffect(
					tile =>
						pipe(
							ahead(tile, generation),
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
				Stream.map(items => ({generation, items})),
				// An account that changes ends what was asked for the one before, not the looking ahead itself.
				Stream.catchCause(cause => Stream.fromEffectDrain(Effect.logDebug('Looking ahead ended', cause)))
			)
		})
	)
	const wantedAtom = Atom.readable(get => ({isLive: isLive(get(list)), list: get(list), opened: get(openedAtom)}))
	yield* pipe(
		Atom.toStream(wantedAtom),
		// Whoever opens the app or a save comes first, and an account that leaves takes what it asked with it.
		Stream.switchMap(wanted =>
			wanted.isLive ? Stream.concat(Stream.fromEffectDrain(Effect.sleep('3 seconds')), gather) : Stream.empty
		),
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
		// The saves Stash has not taken, at once: those it took are let go, and each that waits is sent again on its own.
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

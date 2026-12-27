import {
	Array,
	Cause,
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

import {Atom, AtomRpc} from 'effect/reactivity'
import {Command, Query, UiRpc} from 'effect/ui'

import {revisions} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {NoteId, NotePage, NoteTile, NotesRpcs, TagMark} from '#notes/contract.ts'
import type {NotesError} from '#notes/contract.ts'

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

// What a device keeps: the list, and what the notes opened last say, the latest first.
export class Copy extends Schema.Class<Copy, {readonly brand: unique symbol}>('stash/Copy')({
	list: List,
	pages: Schema.Record(NoteId, NotePage)
}) {
	static next(previous: Option.Option<Copy>, list: List, opened: Record.ReadonlyRecord<string, NotePage>) {
		const notes = Array.take(list.notes, OFFLINE_NOTES)
		const listed = HashSet.fromIterable<string>(Array.map(notes, Struct.get('id')))
		const kept = Option.match(previous, {onNone: Record.empty<string, NotePage>, onSome: Struct.get('pages')})
		return Copy.make({
			list: List.make({...Struct.pick(list, ['revision', 'tags']), notes}),
			pages: pipe(
				// The opened one stands first with what it says now.
				{...opened, ...kept, ...opened},
				Record.toEntries,
				Array.filter(entry => HashSet.has(listed, entry[0])),
				Array.mapAccum(0, (used, entry) => {
					const size = used + entry[1].note.length + Record.size(entry[1].shapes) * 32
					return size <= OFFLINE_PAGES ? [size, Option.some(entry)] : [used, Option.none<typeof entry>()]
				}),
				Tuple.get(1),
				Array.getSomes,
				Record.fromEntries
			)
		})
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
	// What this device shows offline: the newest notes, their pictures kept apart from them, and what those opened last say.
	const saved = yield* deviceView(shell, Copy, WallRoute, (read, route, previous) => {
		const id = Option.getOrUndefined(Option.flatMap(route.search.tile, Schema.decodeUnknownOption(NoteId)))
		const page = Predicate.isUndefined(id) ? Option.none() : read(settledAtoms(id))
		const opened = Predicate.isUndefined(id) || Option.isNone(page) ? {} : {[id]: page.value}
		return Option.map(read(list), whole => Copy.next(previous, whole, opened))
	})
	MutableRef.set(
		reopened,
		pipe(
			saved.reopened,
			Option.map(Struct.get('list')),
			Option.filter(found => found.notes.length < OFFLINE_NOTES)
		)
	)

	return {
		account: shell.account,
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
	Capture: {id: NoteId, link: Schema.String},
	Delete: {id: NoteId},
	Discard: {id: ShareId},
	Retry: {id: NoteId}
})

const services = Effect.all({device: Device, reads: StashReads}, {concurrency: 1})

function problemText(cause: Cause.Cause<unknown>) {
	const error = Cause.squash(cause)
	if (Predicate.hasProperty(error, 'message') && Predicate.isString(error.message)) return error.message
	return 'Stash could not complete this action.'
}

// Runs what the person asked, and answers with what went wrong, if anything.
export class Run extends Command.Service<Run>()('Stash/Run', {
	args: {action: Action},
	success: Schema.Struct({problem: Schema.OptionFromUndefinedOr(Schema.String), saved: Schema.Option(NoteId)})
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			services,
			use => request =>
				Effect.matchCause(
					Action.match(request.action, {
						Capture: input => use.reads.capture(input.id, input.link),
						Delete: input => use.reads.remove(input.id),
						// The phone may be sending it at this very moment, so Stash is told too, without waiting for its answer.
						Discard: input =>
							pipe(
								use.reads.remove(NoteId.make(input.id)),
								Effect.ignore({log: 'Warn', message: 'Stash was not told of a deleted share'}),
								Effect.forkDetach,
								Effect.andThen(use.device.discardShare(input.id))
							),
						Retry: input => use.reads.retry(input.id)
					}),
					{
						onFailure: cause => ({problem: Option.some(problemText(cause)), saved: Option.none()}),
						onSuccess: answer => ({problem: Option.none(), saved: Option.liftPredicate(answer, Schema.is(NoteId))})
					}
				)
		)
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

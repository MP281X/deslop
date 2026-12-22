import {
	Array,
	Cache,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Order,
	Predicate,
	Semaphore,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'
import type {Duration} from 'effect'

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Route} from 'effect/ui'

import {DeleteFailure} from '@deslop/components/undo'
import {foldDeltas, keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {NoteId, NotesError, NotesRpcs, NoteItem, TagName} from '#notes/contract.ts'
import type {ListVersion} from '#notes/contract.ts'
import {CaptureOffer, DroppedItem} from '#notes/shared.ts'

// Deletes out at once: more than a person can ask for in the seconds one waits for its answer.
const MAX_DELETES = 1000

// How many notes open offline: with the articles kept beside them, their copy stays inside what a device saves.
const OFFLINE_NOTES = 1000

export type SearchQuery = typeof SearchQuery.Type
// The search typed travels in every route as `q`, so a reload or a shared link keeps it.
export const SearchQuery = Schema.OptionFromOptional(Schema.NonEmptyString)

export type TagFilter = typeof TagFilter.Type
// The tag the rail narrows the notes to travels beside the search as `tag`, apart from it, so the bar's search stays closed while a tag is chosen.
export const TagFilter = Schema.OptionFromOptional(TagName)

export type StashRoute = typeof StashRoute.Type
export const StashRoute = Route.union({
	Article: Route.make('/notes/:id', {params: {id: NoteId}, search: {q: SearchQuery, tag: TagFilter}}),
	Home: Route.make('/', {search: {q: SearchQuery, tag: TagFilter}}),
	NotFound: Route.make('/*')
})

// The search a route carries, none on a page that has no list.
export function queryOf(route: StashRoute) {
	return StashRoute.isAnyOf(['NotFound'])(route) ? Option.none<string>() : route.search.q
}

// The tag a route narrows the notes to, none on a page that has no list.
export function tagOf(route: StashRoute) {
	return StashRoute.isAnyOf(['NotFound'])(route) ? Option.none<TagName>() : route.search.tag
}

// A search as a route keeps it: none for an empty one.
export function queryParam(text: string) {
	return Option.liftPredicate(String.trim(text), String.isNonEmpty)
}

// The note the home opens on: the newest ready one the rail's tag keeps, any while no note carries the tag.
function openedOn(notes: readonly NoteItem[], tag: Option.Option<TagName>) {
	const tagged = Option.match(tag, {
		onNone: () => notes,
		onSome: chosen => Array.filter(notes, note => Array.contains(note.tags, chosen))
	})
	return Array.findFirst(Array.isReadonlyArrayEmpty(tagged) ? notes : tagged, note => note.status === 'ready')
}

export function articleOf(route: StashRoute) {
	return StashRoute.isAnyOf(['Article'])(route) ? Option.some(route.params.id) : Option.none<NoteId>()
}

// A save the share extension queued, named by the file it waits in.
export type ShareId = typeof ShareId.Type
export const ShareId = Schema.String.pipe(Schema.brand('ShareId'))

// A save the share extension sent that Stash hasn’t taken yet: still with its background upload, or couldn’t be taken and is sent again each minute until it is or is deleted; one Stash refused for good says why and waits to be deleted.
export class Refused extends Schema.Class<Refused, {readonly brand: unique symbol}>('stash/Refused')({
	id: ShareId,
	refusal: Schema.OptionFromOptionalKey(Schema.String),
	sending: Schema.OptionFromOptionalKey(Schema.Literal('true')),
	text: Schema.String
}) {}

const newestFirst = listReducer(
	pipe(
		Order.mapInput(DateTime.Order, (item: NoteItem) => item.createdAt),
		Order.combine(Order.mapInput(Order.String, (item: NoteItem) => item.id)),
		Order.flip
	),
	(note: NoteItem) => note.id,
	Order.String
)

// A search's ids, in no order of their own: the list they pick from has one.
const matches = listReducer(Order.String, Function.identity<NoteId>, Order.String)

// The newest notes the offline copy keeps, the same list for the same notes, so opening a note writes a bounded copy instead of weighing the whole library again.
const offline = new WeakMap<readonly NoteItem[], readonly NoteItem[]>()

function newestOf(notes: readonly NoteItem[]) {
	if (notes.length <= OFFLINE_NOTES) return notes
	const known = offline.get(notes)
	if (Predicate.isNotUndefined(known)) return known
	const kept = Array.take(notes, OFFLINE_NOTES)
	offline.set(notes, kept)
	return kept
}

export class SavedArticle extends Schema.Class<SavedArticle, {readonly brand: unique symbol}>('stash/SavedArticle')({
	body: Schema.String,
	id: NoteId
}) {}

// What this device shows offline: the list, and the articles read last, newest first.
export class SavedStash extends Schema.Class<SavedStash, {readonly brand: unique symbol}>('stash/SavedStash')({
	articles: Schema.Array(SavedArticle),
	notes: Schema.Array(NoteItem.json)
}) {
	// The copy to save from what is read now and what the last copy kept: a detail still loading keeps the last one, and a deleted note lets go of its body. Bound the bodies so that the list has room.
	static keep(
		current: {readonly article: Option.Option<SavedArticle>; readonly notes: SavedStash['notes']},
		previous: Option.Option<SavedStash>
	) {
		// The one just read first, then the ones read before that still exist, at most twenty.
		const articles = pipe(
			Option.toArray(current.article),
			Array.appendAll(Option.match(previous, {onNone: Array.empty<SavedArticle>, onSome: Struct.get('articles')})),
			Array.dedupeWith((one, other) => one.id === other.id),
			Array.filter(saved => Array.some(current.notes, note => note.id === saved.id && note.status === 'ready')),
			Array.take(20),
			Array.mapAccum(0, (used, article) => {
				const next = used + String.length(article.body)
				return Tuple.make(
					next,
					Option.liftPredicate(article, () => next <= 400_000)
				)
			}),
			Tuple.get(1),
			Array.getSomes
		)
		const opened = HashSet.fromIterable(Array.map(articles, Struct.get('id')))
		const newest = newestOf(current.notes)
		// An older note opened lately stays listed too, or its article could not be reached.
		const older = pipe(
			current.notes,
			Array.drop(OFFLINE_NOTES),
			Array.filter(note => HashSet.has(opened, note.id))
		)
		return SavedStash.make({
			articles,
			notes: Array.isReadonlyArrayEmpty(older) ? newest : Array.appendAll(newest, older)
		})
	}

	static body(id: NoteId) {
		return (copy: SavedStash) =>
			pipe(
				copy.articles,
				Array.findFirst(found => found.id === id),
				Option.map(Struct.get('body'))
			)
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	// The list outlives a dropped connection: opened again, it asks only for what changed since the version it holds. Another account starts over.
	const notes = shell.stream(Client.runtime, get => {
		const held = MutableRef.make(Option.none<{readonly notes: readonly NoteItem[]; readonly version: ListVersion}>())
		const listed = Client.pipe(
			Effect.map(call => call('notes.events', {version: Option.map(MutableRef.get(held), Struct.get('version'))})),
			Stream.unwrap,
			Stream.map(event => {
				const before = Option.match(MutableRef.get(held), {onNone: Array.empty<NoteItem>, onSome: Struct.get('notes')})
				// Nothing missed keeps the very list on screen, so nothing is worked out again.
				const after =
					!event.reset && Array.isReadonlyArrayEmpty(event.removed) && Array.isReadonlyArrayEmpty(event.upserted)
						? before
						: newestFirst(before, event)
				MutableRef.set(held, Option.some({notes: after, version: event.version}))
				return after
			})
		)
		return keepValueThroughOutages(get, listed, reconnectOnDrop)
	})
	const articleAtoms = Atom.family((id: NoteId) => liveAtom(shell, Client, 'notes.article', {id}))
	// The note open now joins what the copy kept: on the home, the newest ready one its detail opens on.
	const saved = yield* deviceView(
		shell,
		SavedStash,
		StashRoute,
		(read, route, previous) => {
			const listed = read(notes)
			const newest = Option.flatMap(listed, found => openedOn(found, tagOf(route)))
			const shownId = Option.orElse(articleOf(route), () =>
				StashRoute.isAnyOf(['Home'])(route) ? Option.map(newest, Struct.get('id')) : Option.none()
			)
			const article = Option.map(
				Option.all({body: Option.flatMap(shownId, id => read(articleAtoms(id))), id: shownId}),
				found => SavedArticle.make(found)
			)
			return Option.map(listed, found => SavedStash.keep({article, notes: found}, previous))
		},
		{
			// If long articles or a large library overflow the copy, still reopen the newest summaries.
			compact: copy => SavedStash.make({articles: [], notes: Array.take(copy.notes, 250)})
		}
	)

	// Every write of a delete holds one permit while it is out, and a save takes them all first: whatever was deleted before it is gone once the server reads it, so a link saved again brings its note back there.
	const deletes = yield* Semaphore.make(MAX_DELETES)

	return {
		account: shell.account,
		afterDeletes: Semaphore.withPermits(deletes, MAX_DELETES, Effect.void),
		article: Atom.family((id: NoteId) => saved.read(articleAtoms(id), SavedStash.body(id))),
		capture: Effect.fnUntraced(function* (id: NoteId, text: string) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.capture', {id, text})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		notes: saved.read(notes, copy => Option.some(copy.notes)),
		// Asks Gateway again unless a check for this account is already on its way, as on every activation.
		recheck: shell.recheck,
		remove: Effect.fnUntraced(function* (id: NoteId) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.remove', {id})).pipe(
				Effect.provideContext(context),
				writeOutcome,
				Semaphore.withPermit(deletes)
			)
		}),
		restore: Effect.fnUntraced(function* (id: NoteId) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.restore', {id})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		retry: Effect.fnUntraced(function* (id: NoteId) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.retry', {id})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		savedSignOut: saved.signOut,
		// The ids of the notes a search matches, which the list already holds.
		search: Atom.family((query: string) => {
			const events = Stream.unwrap(Effect.map(Client, call => call('notes.search', {query})))
			const found = foldDeltas(events, matches)
			return shell.stream(Client.runtime, get => keepValueThroughOutages(get, found, reconnectOnDrop))
		})
	}
})

export class StashReads extends Context.Service<StashReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/stash/reads/StashReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// What each host does on its own: open a post, take a drop and save its photo, and hand over, resend or drop the saves the share extension queued.
export class Device extends Context.Service<
	Device,
	{
		readonly activation: Stream.Stream<void>
		// Lets go of a queued save Stash has not taken, so it is never sent again.
		readonly discardShare: (id: ShareId) => Effect.Effect<void, NotesError>
		readonly drop: Option.Option<(available: boolean) => Stream.Stream<CaptureOffer>>
		readonly openLink: (url: string) => Effect.Effect<void, NotesError>
		// Only a host that takes drops has photos to save.
		readonly savePhoto: Option.Option<(id: NoteId, jpeg: Blob) => Effect.Effect<NoteId, NotesError>>
		// The saves Stash refused or couldn’t take, after the ones it took are let go.
		readonly settleShares: Effect.Effect<readonly Refused[], NotesError>
		// Only a host whose picture view cannot send the session keeps pictures: a local file for a Stash path, by its key.
		readonly thumbnail: Option.Option<(path: string) => Effect.Effect<string, NotesError>>
	}
>()('@deslop/stash/reads/Device') {}

export const activated = Stream.unwrap(Effect.map(Device, Struct.get('activation')))

export function dropped(options: {available: boolean}) {
	return Stream.unwrap(
		Effect.map(Device, device =>
			Option.match(device.drop, {onNone: () => Stream.empty, onSome: drop => drop(options.available)})
		)
	)
}

// A fast scroll must not start a full library download. Only appearing rows ask, at most three at once.
export class LoadPicture extends Command.Service<LoadPicture>()('Stash/LoadPicture', {
	args: {key: Schema.String},
	success: Schema.Option(Schema.String)
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const device = yield* Device
			const slots = yield* Semaphore.make(3)
			// Coalesce list and reader requests only while the command is alive. An interrupted read leaves no pending flag on the row.
			const loading = yield* Cache.make({
				capacity: 128,
				lookup: (key: string) =>
					Option.match(device.thumbnail, {
						onNone: () => Effect.succeedNone,
						onSome: thumbnail => Effect.option(Semaphore.withPermit(slots, thumbnail(key)))
					}),
				timeToLive: 0
			})
			return request => Cache.get(loading, request.key)
		})
	)
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	Capture: {id: NoteId, input: DroppedItem},
	Discard: {id: ShareId},
	OpenLink: {url: Schema.String},
	Retry: {id: NoteId}
})

const services = Effect.all({device: Device, reads: StashReads, registry: AtomRegistry.AtomRegistry}, {concurrency: 1})

function problemText(cause: Cause.Cause<unknown>) {
	const error = Cause.squash(cause)
	if (Predicate.hasProperty(error, 'message') && Predicate.isString(error.message)) return error.message
	return 'Stash could not complete this action.'
}

// A write not answered in its time says it could not be confirmed.
function confirmed(duration: Duration.Input) {
	return Effect.timeoutOrElse({
		duration,
		orElse: () =>
			WriteError.make({
				cause: 'timeout',
				message: 'Stash could not confirm the action. Check your notes before repeating it.',
				outcome: 'uncertain'
			})
	})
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
				Action.match(request.action, {
					Capture: input =>
						Effect.andThen(
							use.reads.afterDeletes,
							DroppedItem.match(input.input, {
								Link: link => use.reads.capture(input.id, link.text),
								Photo: photo =>
									Option.match(use.device.savePhoto, {
										onNone: () =>
											Effect.fail(NotesError.make({message: 'Drop a photo on Stash’s page.', reason: Option.none()})),
										onSome: save => save(input.id, photo.jpeg)
									})
							})
						),
					Discard: input => use.device.discardShare(input.id),
					OpenLink: input => use.device.openLink(input.url),
					Retry: input => use.reads.retry(input.id)
				}).pipe(
					confirmed('1 minute'),
					Effect.matchCause({
						onFailure: cause => ({problem: Option.some(problemText(cause)), saved: Option.none<NoteId>()}),
						onSuccess: answer => ({
							problem: Option.none<string>(),
							saved: Option.liftPredicate(answer, Schema.is(NoteId))
						})
					})
				)
		)
	)
}

// Why a delete or its Undo failed, in words and for what the screen does next.
export class WriteFailure extends Schema.Class<WriteFailure, {readonly brand: unique symbol}>('Stash/WriteFailure')({
	kind: DeleteFailure,
	text: Schema.String
}) {}

// Deletes a note, or brings it back while the server still keeps it, and answers with what went wrong, if anything. An Undo waits for its note's delete to end: sent together, the server may run it first, such as while it asks who the caller is.
export class Delete extends Command.Service<Delete>()('Stash/Delete', {
	args: {id: NoteId, undo: Schema.Boolean},
	success: Schema.Option(WriteFailure)
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* StashReads
			const inTurn = yield* keyedLock<NoteId>()
			return (request: {readonly id: NoteId; readonly undo: boolean}) =>
				pipe(
					request.undo
						? Effect.filterOrFail(reads.restore(request.id), Function.identity<boolean>, () =>
								NotesError.make({message: 'It was already deleted for good.', reason: Option.none()})
							)
						: reads.remove(request.id),
					// Well within the time the server keeps the note, so an Undo that waited for its delete still finds it.
					confirmed('15 seconds'),
					sent => inTurn(request.id, sent),
					Effect.matchCause({
						onFailure: cause =>
							Option.some(
								WriteFailure.make({
									kind: pipe(
										Cause.squash(cause),
										Option.liftPredicate(Schema.is(WriteError)),
										Option.match({
											onNone: Function.constant('refused' as const),
											onSome: lost => (lost.outcome === 'uncertain' ? 'unsure' : 'unsent')
										})
									),
									text: problemText(cause)
								})
							),
						onSuccess: Option.none<WriteFailure>
					})
				)
		})
	)
}

const droppedItem = {
	onFailure: (cause: Cause.Cause<unknown>) => ({
		input: Option.none<DroppedItem>(),
		problem: Option.some(problemText(cause))
	}),
	onSuccess: (input: DroppedItem) => ({input: Option.some(input), problem: Option.none<string>()})
}

// Reads a drop before sending anything, so an unreadable one says why without a request.
export class ReadDrop extends Command.Service<ReadDrop>()('Stash/ReadDrop', {
	args: {offer: CaptureOffer},
	success: Schema.Struct({
		input: Schema.OptionFromOptional(DroppedItem),
		problem: Schema.OptionFromOptional(Schema.String)
	})
}) {
	static readonly layer = this.toLayer(Effect.succeed(request => Effect.matchCause(request.offer.read, droppedItem)))
}

// The saves the share extension queued, once the account answers: the outstanding ones keep their original capture ids. None when the queue could not be read, so the last look stands. The account check joins one already on its way, so an activation reads it once.
export class Settle extends Command.Service<Settle>()('Stash/Settle', {
	args: {recheck: Schema.Boolean},
	success: Schema.Option(Schema.Array(Refused))
}) {
	static readonly layer = this.toLayer(
		Effect.map(services, use =>
			Effect.fnUntraced(function* (request) {
				if (request.recheck) use.reads.recheck()
				if (
					Option.isNone(
						yield* Effect.option(AtomRegistry.getResult(use.registry, use.reads.account, {suspendOnWaiting: true}))
					)
				) {
					return Option.none()
				}
				// A failed hand-over leaves every save queued for the next look.
				return yield* use.device.settleShares.pipe(
					Effect.asSome,
					Effect.catchTag('NotesError', error =>
						Effect.as(Effect.logWarning('Queued shares could not be settled', error), Option.none())
					)
				)
			})
		)
	)
}

export function parentOf(route: StashRoute) {
	return StashRoute.Home({search: {q: queryOf(route), tag: tagOf(route)}})
}

function depthOf(route: StashRoute) {
	return Option.some(StashRoute.isAnyOf(['Home'])(route) ? 0 : 1)
}

export const navigation = workspaceNavigation(StashRoute, depthOf, (previous, target) => previous._tag === target._tag)

export const layerStash = Layer.provideMerge(
	Layer.mergeAll(Delete.layer, LoadPicture.layer, Run.layer, ReadDrop.layer, Settle.layer),
	StashReads.layer
)

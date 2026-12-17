import {
	Array,
	Cache,
	Cause,
	Context,
	DateTime,
	Effect,
	Equal,
	Function,
	Layer,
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

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Route} from 'effect/ui'

import {foldDeltas, keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {NoteId, NotesError, NotesRpcs, NoteItem, Page, RuleChange, TagItem, TagName} from '#notes/contract.ts'
import {CaptureOffer, DroppedItem} from '#notes/shared.ts'

export type SearchQuery = typeof SearchQuery.Type
// The search typed travels in every route as `q`, so a reload or a shared link keeps it.
export const SearchQuery = Schema.OptionFromOptional(Schema.NonEmptyString)

export type StashRoute = typeof StashRoute.Type
export const StashRoute = Route.union({
	Article: Route.make('/saves/:id', {
		params: {id: NoteId},
		search: {q: SearchQuery, range: Schema.OptionFromOptional(TimeFrame), tag: Schema.OptionFromOptional(TagName)}
	}),
	Home: Route.make('/', {
		search: {
			q: SearchQuery,
			range: Schema.OptionFromOptional(TimeFrame),
			view: Schema.OptionFromOptional(Schema.Literal('tags'))
		}
	}),
	NotFound: Route.make('/*'),
	Tag: Route.make('/tags/:tag', {
		params: {tag: TagName},
		search: {q: SearchQuery, range: Schema.OptionFromOptional(TimeFrame)}
	})
})

// The search a route carries, none on a page that has no list.
export function queryOf(route: StashRoute) {
	return StashRoute.isAnyOf(['NotFound'])(route) ? Option.none<string>() : route.search.q
}

// A search as a route keeps it: none for an empty one.
export function queryParam(text: string) {
	return Option.liftPredicate(String.trim(text), String.isNonEmpty)
}

export function rangeOf(route: StashRoute): TimeFrame {
	return StashRoute.match(route, {
		Article: found => Option.getOrElse(found.search.range, Function.constant('7d' as const)),
		Home: found => Option.getOrElse(found.search.range, Function.constant('7d' as const)),
		NotFound: Function.constant('7d' as const),
		Tag: found => Option.getOrElse(found.search.range, Function.constant('7d' as const))
	})
}

export function articleOf(route: StashRoute) {
	return StashRoute.isAnyOf(['Article'])(route) ? Option.some(route.params.id) : Option.none<NoteId>()
}

export function tagOf(route: StashRoute) {
	return StashRoute.match(route, {
		Article: Function.constant(Option.none<TagName>()),
		Home: Function.constant(Option.none<TagName>()),
		NotFound: Function.constant(Option.none<TagName>()),
		Tag: found => Option.some(found.params.tag)
	})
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

// The tag a detail opens on without one chosen: the one the feed changed last, else the newest note's first.
export function newestTag(feed: readonly RuleChange[], notes: readonly NoteItem[]) {
	return Array.match(feed, {
		onEmpty: () =>
			pipe(
				notes,
				Array.findFirst(note => Array.isReadonlyArrayNonEmpty(note.tags)),
				Option.flatMap(note => Array.head(note.tags))
			),
		onNonEmpty: changes =>
			Option.some(
				Array.max(
					changes,
					Order.mapInput(DateTime.Order, change => change.createdAt)
				).tag
			)
	})
}

export class SavedArticle extends Schema.Class<SavedArticle, {readonly brand: unique symbol}>('stash/SavedArticle')({
	body: Schema.String,
	id: NoteId
}) {}

// The one just read first, then the ones read before that still exist, at most twenty.
function retained<A>(
	fresh: Option.Option<A>,
	previous: readonly A[],
	options: {readonly exists: (item: A) => boolean; readonly key: (item: A) => string}
) {
	return pipe(
		Option.toArray(fresh),
		Array.appendAll(previous),
		Array.dedupeWith((one, other) => options.key(one) === options.key(other)),
		Array.filter(options.exists),
		Array.take(20)
	)
}

// What this device shows offline: the list, the tags, the feed, and the articles and pages read last, newest first.
export class SavedStash extends Schema.Class<SavedStash, {readonly brand: unique symbol}>('stash/SavedStash')({
	articles: Schema.Array(SavedArticle),
	feed: Schema.OptionFromOptionalKey(Schema.Array(RuleChange.json)),
	notes: Schema.Array(NoteItem.json),
	pages: Schema.Array(Schema.toCodecJson(Page)),
	tags: Schema.Array(TagItem)
}) {
	// The copy to save from what is read now and what the last copy kept: a feed or detail still loading keeps the last one, and a deleted save or tag lets go of its body or page. Bound the bodies so that the list and tags have room.
	static keep(
		current: {
			readonly article: Option.Option<SavedArticle>
			readonly feed: SavedStash['feed']
			readonly notes: SavedStash['notes']
			readonly page: Option.Option<Page>
			readonly tags: SavedStash['tags']
		},
		previous: Option.Option<SavedStash>
	) {
		const articles = retained(
			current.article,
			Option.match(previous, {onNone: Array.empty, onSome: Struct.get('articles')}),
			{
				exists: saved => Array.some(current.notes, note => note.id === saved.id && note.status === 'ready'),
				key: Struct.get('id')
			}
		)
		return SavedStash.make({
			articles: Array.getSomes(
				Array.mapAccum(articles, 0, (used, article) => {
					const next = used + String.length(article.body)
					return Tuple.make(
						next,
						Option.liftPredicate(article, () => next <= 400_000)
					)
				})[1]
			),
			feed: Option.orElse(current.feed, () => Option.flatMap(previous, Struct.get('feed'))),
			notes: current.notes,
			pages: retained(current.page, Option.match(previous, {onNone: Array.empty, onSome: Struct.get('pages')}), {
				exists: saved => Array.some(current.tags, tag => tag.name === saved.tag),
				key: Struct.get('tag')
			}),
			tags: current.tags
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

	static page(tag: TagName) {
		return (copy: SavedStash) => Array.findFirst(copy.pages, found => found.tag === tag)
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	function notesAtom(query: Option.Option<string>) {
		const events = Effect.map(Client, call =>
			Option.match(query, {
				onNone: () => call('notes.events', undefined),
				onSome: found => call('notes.search', {query: found})
			})
		)
		return shell.stream(Client.runtime, get =>
			keepValueThroughOutages(get, foldDeltas(Stream.unwrap(events), newestFirst), reconnectOnDrop)
		)
	}

	const notes = notesAtom(Option.none())
	const tags = liveAtom(shell, Client, 'tags.list')
	const feedAtom = liveAtom(shell, Client, 'pages.feed')
	const articleAtoms = Atom.family((id: NoteId) => liveAtom(shell, Client, 'notes.article', {id}))
	const pageAtoms = Atom.family((tag: TagName) => liveAtom(shell, Client, 'pages.page', {tag}))
	// The detail open now joins what the copy kept: a home's save is the newest ready one its detail opens on, and its page the newest tag's only with no such save.
	const saved = yield* deviceView(
		shell,
		SavedStash,
		StashRoute,
		(read, route, previous) => {
			const listed = read(notes)
			const feed = Option.orElse(read(feedAtom), () => Option.flatMap(previous, Struct.get('feed')))
			const home = StashRoute.isAnyOf(['Home'])(route)
			const newest = Option.flatMap(
				listed,
				Array.findFirst(note => note.status === 'ready')
			)
			const shownId = Option.orElse(articleOf(route), () =>
				home ? Option.map(newest, Struct.get('id')) : Option.none()
			)
			const shown = home
				? newestTag(Option.getOrElse(feed, Array.empty), Option.getOrElse(listed, Array.empty))
				: tagOf(route)
			const article = Option.map(
				Option.all({body: Option.flatMap(shownId, id => read(articleAtoms(id))), id: shownId}),
				found => SavedArticle.make(found)
			)
			const page = Option.flatMap(shown, tag => read(pageAtoms(tag)))
			return Option.map(Option.all({notes: listed, tags: read(tags)}), found =>
				SavedStash.keep({...found, article, feed, page}, previous)
			)
		},
		{
			// If long articles or a large library overflow the copy, still reopen the newest summaries.
			compact: copy =>
				SavedStash.make({
					articles: [],
					feed: Option.map(copy.feed, Array.take(50)),
					notes: Array.take(copy.notes, 250),
					pages: [],
					tags: Array.take(copy.tags, 250)
				})
		}
	)

	return {
		account: shell.account,
		article: Atom.family((id: NoteId) => saved.read(articleAtoms(id), SavedStash.body(id))),
		capture: Effect.fnUntraced(function* (id: NoteId, text: string) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.capture', {id, text})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		feed: saved.read(feedAtom, Struct.get('feed')),
		notes: saved.read(notes, copy => Option.some(copy.notes)),
		page: Atom.family((tag: TagName) => saved.read(pageAtoms(tag), SavedStash.page(tag))),
		// Asks Gateway again unless a check for this account is already on its way, as on every activation.
		recheck: shell.recheck,
		remove: Effect.fnUntraced(function* (id: NoteId) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.remove', {id})).pipe(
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
		search: Atom.family((query: string) => notesAtom(Option.some(query))),
		tags: saved.read(tags, copy => Option.some(copy.tags))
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
	Remove: {id: NoteId},
	Retry: {id: NoteId}
})

const services = Effect.all({device: Device, reads: StashReads, registry: AtomRegistry.AtomRegistry}, {concurrency: 1})

export function problemText(cause: Cause.Cause<unknown>) {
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
				Action.match(request.action, {
					Capture: input =>
						DroppedItem.match(input.input, {
							Link: link => use.reads.capture(input.id, link.text),
							Photo: photo =>
								Option.match(use.device.savePhoto, {
									onNone: () =>
										Effect.fail(NotesError.make({message: 'Drop a photo on Stash’s page.', reason: Option.none()})),
									onSome: save => save(input.id, photo.jpeg)
								})
						}),
					Discard: input => use.device.discardShare(input.id),
					OpenLink: input => use.device.openLink(input.url),
					Remove: input => use.reads.remove(input.id),
					Retry: input => use.reads.retry(input.id)
				}).pipe(
					Effect.timeoutOrElse({
						duration: '1 minute',
						orElse: () =>
							NotesError.make({
								message: 'Stash could not confirm the action. Check your saves before repeating it.',
								reason: Option.none()
							})
					}),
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

// A source opened from a tag is one level deeper. Direct links and reloads can restore its parent too.
export function sourceTag(route: StashRoute) {
	return StashRoute.isAnyOf(['Article'])(route) ? route.search.tag : Option.none<TagName>()
}

export function parentOf(route: StashRoute) {
	const search = {q: queryOf(route), range: Option.some(rangeOf(route))}
	return Option.match(sourceTag(route), {
		onNone: () =>
			StashRoute.Home({search: {...search, view: Option.map(tagOf(route), Function.constant('tags' as const))}}),
		onSome: tag => StashRoute.Tag({params: {tag}, search})
	})
}

function depthOf(route: StashRoute) {
	if (StashRoute.isAnyOf(['Home'])(route)) return Option.some(0)
	return Option.some(Option.isSome(sourceTag(route)) ? 2 : 1)
}

export const navigation = workspaceNavigation(
	StashRoute,
	depthOf,
	(previous, target) =>
		previous._tag === target._tag &&
		rangeOf(previous) === rangeOf(target) &&
		Equal.equals(tagOf(previous), tagOf(target)) &&
		!(
			Predicate.isTagged(previous, 'Home') &&
			Predicate.isTagged(target, 'Home') &&
			!Equal.equals(previous.search.view, target.search.view)
		)
)

export const layerStash = Layer.provideMerge(
	Layer.mergeAll(LoadPicture.layer, Run.layer, ReadDrop.layer, Settle.layer),
	StashReads.layer
)

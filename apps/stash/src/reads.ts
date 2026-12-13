import {
	Cache,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Predicate,
	Semaphore,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Route, Router} from 'effect/ui'

import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {NoteId, NotesError, NotesRpcs, NoteItem, TagItem, TagName} from '#notes/contract.ts'
import {CaptureOffer, Clipboard} from '#notes/shared.ts'

export type StashRoute = typeof StashRoute.Type
export const StashRoute = Route.union({
	Article: Route.make('/saves/:id', {params: {id: NoteId}}),
	Home: Route.make('/', {search: {range: Schema.OptionFromOptional(TimeFrame)}}),
	NotFound: Route.make('/*'),
	Tag: Route.make('/tags/:tag', {params: {tag: TagName}, search: {range: Schema.OptionFromOptional(TimeFrame)}})
})

export function rangeOf(route: StashRoute): TimeFrame {
	return StashRoute.match(route, {
		Article: Function.constant('7d' as const),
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

class SavedStash extends Schema.Class<SavedStash, {readonly brand: unique symbol}>('stash/SavedStash')({
	notes: Schema.Array(NoteItem.json),
	tags: Schema.Array(TagItem)
}) {}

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
	const saved = yield* deviceView(shell, SavedStash, StashRoute, read =>
		Option.map(Option.all({notes: read(notes), tags: read(tags)}), found => SavedStash.make(found))
	)

	return {
		account: shell.account,
		article: Atom.family((id: NoteId) => liveAtom(shell, Client, 'notes.article', {id})),
		capture: Effect.fnUntraced(function* (id: NoteId, text: string) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.capture', {id, text})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		feed: liveAtom(shell, Client, 'pages.feed'),
		notes: saved.read(notes, copy => Option.some(copy.notes)),
		page: Atom.family((tag: TagName) => liveAtom(shell, Client, 'pages.page', {tag})),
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
	Capture: {id: NoteId, input: Clipboard},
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
						Clipboard.match(input.input, {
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
						orElse: () => NotesError.make({message: 'Stash did not answer in time.', reason: Option.none()})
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

const pasted = {
	onFailure: (cause: Cause.Cause<unknown>) => ({
		input: Option.none<Clipboard>(),
		problem: Option.some(problemText(cause))
	}),
	onSuccess: (input: Clipboard) => ({input: Option.some(input), problem: Option.none<string>()})
}

// Reads a drop before sending anything, so an unreadable one says why without a request.
export class ReadPaste extends Command.Service<ReadPaste>()('Stash/ReadPaste', {
	args: {offer: CaptureOffer},
	success: Schema.Struct({
		input: Schema.OptionFromOptional(Clipboard),
		problem: Schema.OptionFromOptional(Schema.String)
	})
}) {
	static readonly layer = this.toLayer(Effect.succeed(request => Effect.matchCause(request.offer.read, pasted)))
}

// The saves the share extension queued, once the account answers: the failed ones stay for Retry. None when the queue could not be read, so the last look stands.
export class Settle extends Command.Service<Settle>()('Stash/Settle', {
	args: {},
	success: Schema.Option(Schema.Array(Refused))
}) {
	static readonly layer = this.toLayer(
		Effect.map(services, use =>
			Effect.fnUntraced(function* () {
				use.registry.refresh(use.reads.account)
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

// Leaves a tag's page for the home, keeping the range on screen.
export function homeOf(route: StashRoute) {
	return Command.asNoop(Router.push(StashRoute, StashRoute.Home({search: {range: Option.some(rangeOf(route))}})))
}

export const layerStash = Layer.provideMerge(
	Layer.mergeAll(LoadPicture.layer, Run.layer, ReadPaste.layer, Settle.layer),
	StashReads.layer
)

import {
	Array,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Predicate,
	Schema,
	Stream,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Route, Router} from 'effect/ui'

import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {NoteId, NotesError, NotesRpcs, TagName} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {CaptureOffer, Clipboard} from '#notes/shared.ts'

export type StashRoute = typeof StashRoute.Type
export const StashRoute = Route.union({
	// Each day's new rules over a range, under the chart of what was saved.
	Home: Route.make('/', {search: {range: Schema.OptionFromOptional(TimeFrame)}}),
	NotFound: Route.make('/*'),
	Tag: Route.make('/tags/:tag', {params: {tag: TagName}, search: {range: Schema.OptionFromOptional(TimeFrame)}})
})

export function rangeOf(route: StashRoute): TimeFrame {
	return StashRoute.match(route, {
		Home: found => Option.getOrElse(found.search.range, Function.constant('7d' as const)),
		NotFound: Function.constant('7d' as const),
		Tag: found => Option.getOrElse(found.search.range, Function.constant('7d' as const))
	})
}

export function tagOf(route: StashRoute) {
	return StashRoute.match(route, {
		Home: Function.constant(Option.none<TagName>()),
		NotFound: Function.constant(Option.none<TagName>()),
		Tag: found => Option.some(found.params.tag)
	})
}

// A save the share extension queued, named by the file it waits in.
type ShareId = typeof ShareId.Type
const ShareId = Schema.String.pipe(Schema.brand('ShareId'))

// A save the share extension sent that Stash refused or couldn’t take, waiting for Retry.
export type Refused = typeof Refused.Type
export const Refused = Schema.Struct({id: ShareId, text: Schema.String})

const newestFirst = listReducer(
	pipe(
		Order.mapInput(DateTime.Order, (item: NoteItem) => item.createdAt),
		Order.combine(Order.mapInput(Order.String, (item: NoteItem) => item.id)),
		Order.flip
	),
	(note: NoteItem) => note.id
)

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
		return Client.runtime.atom(get =>
			keepValueThroughOutages(get, foldDeltas(Stream.unwrap(events), newestFirst), reconnectOnDrop)
		)
	}

	return {
		account: shell.account,
		capture: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, id: NoteId, text: string) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.capture', {id, text})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		feed: liveAtom(Client, 'pages.feed'),
		notes: notesAtom(Option.none()),
		page: Atom.family((tag: TagName) => liveAtom(Client, 'pages.page', {tag})),
		remove: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, id: NoteId) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.remove', {id})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		retry: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, id: NoteId) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			return yield* Effect.flatMap(Client, call => call('notes.retry', {id})).pipe(
				Effect.provideContext(context),
				writeOutcome
			)
		}),
		search: Atom.family((query: string) => notesAtom(Option.some(query))),
		tags: liveAtom(Client, 'tags.list')
	}
})

export class StashReads extends Context.Service<StashReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/stash/reads/StashReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// What each host does on its own: open a post, offer the clipboard or a drop, and hand over and resend the saves the share extension queued.
export class Device extends Context.Service<
	Device,
	{
		readonly activation: Stream.Stream<void>
		readonly clipboard: Option.Option<ClipboardOffers<Clipboard, NotesError>>
		readonly drop: Option.Option<(available: boolean) => Stream.Stream<CaptureOffer>>
		readonly openLink: (url: string) => Effect.Effect<void, NotesError>
		readonly savePhoto: (id: NoteId, jpeg: string) => Effect.Effect<boolean | void, NotesError>
		readonly saved: Effect.Effect<void>
		// The saves Stash refused or couldn’t take, after the ones it took are let go.
		readonly settleShares: Effect.Effect<readonly Refused[], NotesError>
	}
>()('@deslop/stash/reads/Device') {}

export const activated = Stream.unwrap(Effect.map(Device, device => device.activation))

export function dropped(options: {available: boolean}) {
	return Stream.unwrap(
		Effect.map(Device, device =>
			Option.match(device.drop, {onNone: () => Stream.empty, onSome: drop => drop(options.available)})
		)
	)
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	Capture: {id: NoteId, input: Clipboard},
	OpenLink: {url: Schema.String},
	Remove: {id: NoteId},
	Retry: {id: NoteId}
})

const services = Effect.all({device: Device, reads: StashReads, registry: AtomRegistry.AtomRegistry}, {concurrency: 1})

function problemText(cause: Cause.Cause<unknown>) {
	const error = Cause.squash(cause)
	if (Predicate.hasProperty(error, 'message') && Predicate.isString(error.message)) return error.message
	return 'Stash could not complete this action.'
}

// Runs what the person asked, and answers with what went wrong, if anything.
export class Run extends Command.Service<Run>()('Stash/Run', {
	args: {action: Action},
	success: Schema.OptionFromUndefinedOr(Schema.String)
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			services,
			use => request =>
				Action.match(request.action, {
					Capture: input =>
						Clipboard.match(input.input, {
							Link: link => use.reads.capture(use.registry, input.id, link.text),
							Photo: photo => use.device.savePhoto(input.id, photo.jpeg)
						}),
					OpenLink: input => use.device.openLink(input.url),
					Remove: input => use.reads.remove(use.registry, input.id),
					Retry: input => use.reads.retry(use.registry, input.id)
				}).pipe(
					Effect.tap(() => (Action.isAnyOf(['Capture'])(request.action) ? use.device.saved : Effect.void)),
					Effect.timeoutOrElse({
						duration: '1 minute',
						orElse: () =>
							NotesError.make({cause: Option.none(), message: 'Stash did not answer in time.', reason: Option.none()})
					}),
					Effect.matchCause({
						onFailure: cause => Option.some(problemText(cause)),
						onSuccess: Function.constant(Option.none<string>())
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

// Reads a copy or a drop before sending anything, so Retry can send it again.
export class ReadPaste extends Command.Service<ReadPaste>()('Stash/ReadPaste', {
	args: {offer: CaptureOffer},
	success: Schema.Struct({
		input: Schema.OptionFromOptional(Clipboard),
		problem: Schema.OptionFromOptional(Schema.String)
	})
}) {
	static readonly layer = this.toLayer(Effect.succeed(request => Effect.matchCause(request.offer.read, pasted)))
}

// The saves the share extension queued, once the account answers: the failed ones stay for Retry.
export class Settle extends Command.Service<Settle>()('Stash/Settle', {args: {}, success: Schema.Array(Refused)}) {
	static readonly layer = this.toLayer(
		Effect.map(services, use =>
			Effect.fnUntraced(function* () {
				use.registry.refresh(use.reads.account)
				if (
					Option.isNone(
						yield* Effect.option(AtomRegistry.getResult(use.registry, use.reads.account, {suspendOnWaiting: true}))
					)
				) {
					return []
				}
				// A failed hand-over leaves every save queued for the next time Stash opens.
				return yield* Effect.catchTag(use.device.settleShares, 'NotesError', error =>
					Effect.as(Effect.logWarning('Queued shares could not be settled', error), Array.empty<Refused>())
				)
			})
		)
	)
}

export const clipboardCaptures = Stream.unwrap(
	Effect.map(services, use =>
		Option.match(use.device.clipboard, {
			onNone: () => Stream.empty,
			onSome: clipboard =>
				clipboard(0, () => Option.isSome(AsyncResult.value(use.registry.get(use.reads.account)))).pipe(
					Stream.mapEffect(answer => Effect.option(answer)),
					Stream.flatMap(answer => Stream.fromIterable(Option.toArray(Option.flatten(answer))))
				)
		})
	)
)

// Leaves a tag's page for the home, keeping the range on screen.
export function homeOf(route: StashRoute) {
	return Command.asNoop(Router.push(StashRoute, StashRoute.Home({search: {range: Option.some(rangeOf(route))}})))
}

export const layerStash = Layer.provideMerge(Layer.mergeAll(Run.layer, ReadPaste.layer, Settle.layer), StashReads.layer)

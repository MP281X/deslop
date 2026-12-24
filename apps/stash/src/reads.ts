import {
	Array,
	Cache,
	Cause,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	Layer,
	MutableRef,
	MutableHashSet,
	Option,
	Order,
	Predicate,
	Queue,
	Ref,
	Semaphore,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command} from 'effect/ui'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {NoteId, NoteTile, NotesError, NotesRpcs} from '#notes/contract.ts'
import type {ListVersion} from '#notes/contract.ts'
import {CaptureOffer, DroppedItem} from '#notes/shared.ts'

// How many notes open offline, so that their copy stays inside what a device saves.
const OFFLINE_NOTES = 1000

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

const newestFirst = listReducer(
	pipe(
		Order.mapInput(DateTime.Order, (item: NoteTile) => item.createdAt),
		Order.combine(Order.mapInput(Order.String, (item: NoteTile) => item.id)),
		Order.flip
	),
	(note: NoteTile) => note.id,
	Order.String
)

// What this device shows offline: the newest notes, their pictures kept apart from them.
export class SavedStash extends Schema.Class<SavedStash, {readonly brand: unique symbol}>('stash/SavedStash')({
	notes: Schema.Array(NoteTile)
}) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	// The list outlives a dropped connection: opened again, it asks only for what changed since the version it holds. Another account starts over.
	const notes = shell.stream(Client.runtime, get => {
		const held = MutableRef.make(Option.none<{readonly notes: readonly NoteTile[]; readonly version: ListVersion}>())
		const listed = Client.pipe(
			Effect.map(call => call('notes.events', {version: Option.map(MutableRef.get(held), Struct.get('version'))})),
			Stream.unwrap,
			Stream.map(event => {
				const before = Option.match(MutableRef.get(held), {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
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
	const saved = yield* deviceView(
		shell,
		SavedStash,
		WallRoute,
		read => Option.map(read(notes), found => SavedStash.make({notes: Array.take(found, OFFLINE_NOTES)})),
		// If a large library overflows the copy, still reopen the newest notes.
		{compact: copy => SavedStash.make({notes: Array.take(copy.notes, 250)})}
	)

	return {
		account: shell.account,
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
		savedSignOut: saved.signOut
	}
})

export class StashReads extends Context.Service<StashReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/stash/reads/StashReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// What each host does on its own: take a drop and save its photo, and hand over, resend or drop the saves the share extension queued.
export class Device extends Context.Service<
	Device,
	{
		readonly activation: Stream.Stream<void>
		// Lets go of a queued save Stash has not taken, so it is never sent again.
		readonly discardShare: (id: ShareId) => Effect.Effect<void, NotesError>
		readonly drop: Option.Option<(available: boolean) => Stream.Stream<CaptureOffer>>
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

// A picture asked for, by its key: the file this device keeps of it, or none where it could not be kept.
export type Fetched = typeof Fetched.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a message's field, made in place
export const Fetched = Schema.Struct({file: Schema.Option(Schema.String), key: Schema.String})

// How often the pictures that arrive reach the page: each time redraws it, so the first shows at once and the rest of a scroll's come together.
const ARRIVALS = Duration.millis(250)

// A fast scroll must not start a full library download. Only appearing rows ask, three load at once, and the row asked for last goes first: those a scroll passed wait behind the ones it stopped on.
export class Pictures extends Context.Service<Pictures>()('@deslop/stash/reads/Pictures', {
	make: Effect.gen(function* () {
		const device = yield* Device
		const scope = yield* Effect.scope
		const slots = yield* Semaphore.make(3)
		const asked = yield* Ref.make<readonly string[]>([])
		const fetched = yield* Queue.unbounded<Fetched>()
		// The pictures whose failure was told: one gone for good fails at every retry.
		const told = MutableHashSet.empty<string>()
		// Coalesce list and reader requests only while one is running. An interrupted read leaves no pending flag on the row.
		const loading = yield* Cache.make({
			capacity: 128,
			lookup: (key: string) =>
				Option.match(device.thumbnail, {
					// A browser keeps none and draws each from its own address, so one that failed is drawn again.
					onNone: () => Effect.succeedSome(key),
					onSome: thumbnail =>
						thumbnail(key).pipe(
							Effect.tapError(error => {
								if (MutableHashSet.has(told, key)) return Effect.void
								MutableHashSet.add(told, key)
								return Effect.logWarning('A picture was not kept, and is asked for again', error)
							}),
							Effect.option
						)
				}),
			timeToLive: 0
		})
		// Each turn loads the last one asked for, whichever ask it was, so every ask's turn runs to its end, also when who asked is gone.
		const turn = Semaphore.withPermit(
			slots,
			Effect.gen(function* () {
				const key = Array.last(yield* Ref.getAndUpdate(asked, Array.dropRight(1)))
				if (Option.isNone(key)) return
				yield* Queue.offer(fetched, Fetched.make({file: yield* Cache.get(loading, key.value), key: key.value}))
			})
		)
		return {
			arrivals: Stream.fromEffectRepeat(Effect.andThen(Effect.sleep(ARRIVALS), Queue.takeAll(fetched))),
			fetch: Effect.fn('Pictures.fetch')(function* (key: string) {
				// Asked for again while it still waits, it only moves to the front.
				yield* Ref.update(asked, keys => pipe(keys, Array.difference([key]), Array.append(key)))
				yield* Fiber.join(yield* Effect.forkIn(turn, scope, {startImmediately: true}))
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export class LoadPictures extends Command.Service<LoadPictures>()('Stash/LoadPictures', {
	args: {keys: Schema.Array(Schema.String)},
	success: Schema.Void
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Pictures,
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- a picture that could not be kept arrives as none, so none stops its siblings.
			pictures => request => Effect.forEach(request.keys, pictures.fetch, {concurrency: 'unbounded', discard: true})
		)
	)
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	Capture: {id: NoteId, input: DroppedItem},
	Delete: {id: NoteId},
	Discard: {id: ShareId},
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
					Delete: input => use.reads.remove(input.id),
					Discard: input => use.device.discardShare(input.id),
					Retry: input => use.reads.retry(input.id)
				}).pipe(
					// A write not answered in its time says it could not be confirmed.
					Effect.timeoutOrElse({
						duration: '1 minute',
						orElse: () =>
							WriteError.make({
								cause: 'timeout',
								message: 'Stash could not confirm the action. Check your notes before repeating it.',
								outcome: 'uncertain'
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

export const layerStash = Layer.provideMerge(
	Layer.mergeAll(LoadPictures.layer, Run.layer, ReadDrop.layer, Settle.layer),
	Layer.merge(StashReads.layer, Pictures.layer)
)

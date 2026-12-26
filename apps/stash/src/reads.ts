import {
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AtomRpc} from 'effect/reactivity'
import {Command} from 'effect/ui'

import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {NoteId, NoteTile, NotesRpcs, TagMark} from '#notes/contract.ts'
import type {NotesError} from '#notes/contract.ts'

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

// The notes, the revision that names them and every tag.
export class List extends Schema.Class<List, {readonly brand: unique symbol}>('stash/List')({
	notes: Schema.Array(NoteTile),
	revision: Schema.String,
	tags: Schema.Array(TagMark)
}) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	// What this launch reopened, while it is a whole list.
	const reopened = MutableRef.make(Option.none<List>())
	// The list outlives a dropped connection and the app: opened again, it says which one it holds. Another account starts over.
	const list = shell.stream(Client, (call, _, generation) => {
		const held = MutableRef.make(generation === 0 ? MutableRef.get(reopened) : Option.none())
		return Stream.map(
			Stream.suspend(() => call('notes.events', {held: Option.map(MutableRef.get(held), Struct.get('revision'))})),
			event => {
				const before = Option.match(MutableRef.get(held), {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
				const after = List.make({
					notes: Option.getOrElse(event.notes, Function.constant(before)),
					...Struct.pick(event, ['revision', 'tags'])
				})
				MutableRef.set(held, Option.some(after))
				return after
			}
		)
	})
	yield* shell.connect(Client)
	// What this device shows offline: the newest notes, their pictures kept apart from them.
	const saved = yield* deviceView(shell, List, WallRoute, read =>
		Option.map(read(list), whole =>
			List.make({...Struct.pick(whole, ['revision', 'tags']), notes: Array.take(whole.notes, OFFLINE_NOTES)})
		)
	)
	MutableRef.set(
		reopened,
		Option.filter(saved.reopened, found => found.notes.length < OFFLINE_NOTES)
	)

	return {
		account: shell.account,
		capture: (id: NoteId, text: string) => shell.write(Client, call => call('notes.capture', {id, text})),
		notes: saved.read(list, Option.some),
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

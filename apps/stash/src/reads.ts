import {
	Array,
	Boolean,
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
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Route} from 'effect/ui'

import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {backOrHome} from '@deslop/components/navigation'
import {foldDeltas} from '@deslop/runtime/client/delta-stream'
import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {Kind, NoteId, NoteItem, NotesError, NotesRpcs} from '#notes/contract.ts'
import {CaptureAttempt, CaptureOffer, Clipboard, kindOf, sourceLabelOf} from '#notes/shared.ts'

const QUEUE_KEYS = ['createdAt', 'file', 'id', 'source', 'tags', 'title'] as const

export type StashRoute = typeof StashRoute.Type
export const StashRoute = Route.union({
	Home: Route.make('/', {
		// The source the list was narrowed to, which a link opened elsewhere keeps.
		search: {
			kind: Schema.optional(Kind),
			note: Schema.optional(NoteId),
			pane: Schema.optional(Schema.Literals(['detail', 'list']))
		}
	}),
	NotFound: Route.make('/*')
})

export function noteOf(route: StashRoute) {
	return StashRoute.match(route, {Home: found => found.search.note, NotFound: Function.constUndefined})
}

export function kindOfRoute(route: StashRoute) {
	return StashRoute.match(route, {Home: found => found.search.kind, NotFound: Function.constUndefined})
}

export function showsDetail(route: StashRoute) {
	return (
		StashRoute.isAnyOf(['Home'])(route) &&
		(route.search.pane === 'detail' || (route.search.pane === undefined && route.search.note !== undefined))
	)
}

type SavedQueue = typeof SavedQueue.Type
const SavedQueue = Schema.Array(
	Schema.Struct({...Struct.pick(NoteItem.json.fields, QUEUE_KEYS), sourceLabel: Schema.String, youtube: Schema.Boolean})
)

const newestFirst = pipe(
	Order.mapInput(DateTime.Order, (item: NoteItem) => item.createdAt),
	Order.combine(Order.mapInput(Order.String, (item: NoteItem) => item.id)),
	Order.flip
)
const apply = listReducer(newestFirst, (note: NoteItem) => note.id)

const changedAccount = NotesError.make({message: 'The account changed before Stash sent the save.'})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	function active(registry: AtomRegistry.AtomRegistry, generation: number) {
		return !registry.get(shell.blocked) && registry.get(shell.credentials) === generation
	}

	class Client extends AtomRpc.Service<Client>()('Stash/Rpc', {
		group: NotesRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	function queueAtom(query?: string) {
		const events = Effect.map(Client, call => {
			if (query === undefined) return call('notes.events', undefined)
			return call('notes.search', {query})
		})
		const source = Boolean.match(query === undefined, {
			onFalse: () => Effect.andThen(Effect.sleep('150 millis'), events),
			onTrue: () => events
		})
		return Client.runtime.atom(get =>
			keepValueThroughOutages(get, foldDeltas(Stream.unwrap(source), apply), reconnectOnDrop)
		)
	}

	const liveQueue = queueAtom()
	const saved = yield* deviceView(shell, SavedQueue, StashRoute, (read, route) => {
		const notes = read(liveQueue)
		if (notes === undefined || !StashRoute.isAnyOf(['Home'])(route)) return undefined
		return Array.map(notes, note => ({
			...Struct.pick(note, QUEUE_KEYS),
			sourceLabel: sourceLabelOf(note),
			youtube: kindOf(note) === 'youtube'
		}))
	})

	const detailAtoms = Atom.family((id: NoteId) => liveAtom(Client, 'notes.detail', {id}))
	const galleryAtoms = Atom.family((note: {readonly id: NoteId; readonly source: string}) =>
		liveAtom(Client, 'notes.gallery', note)
	)

	function write<A, E>(registry: AtomRegistry.AtomRegistry, effect: Effect.Effect<A, E, Client>) {
		return pipe(
			registry,
			AtomRegistry.getResult(Client.runtime),
			Effect.flatMap(context => writeOutcome(Effect.provideContext(effect, context)))
		)
	}

	return {
		account: shell.account,
		active,
		capture: (registry: AtomRegistry.AtomRegistry, id: NoteId, text: string, generation: number) =>
			write(
				registry,
				Effect.flatMap(Client, call => {
					if (!active(registry, generation)) return Effect.fail(changedAccount)
					return call('notes.capture', {id, text})
				})
			),
		credentials: shell.credentials,
		detailAtoms,
		galleryAtoms,
		liveNotes: liveQueue,
		notesAtom: saved.read(
			liveQueue,
			(notes: SavedQueue) =>
				Array.map(notes, note =>
					NoteItem.make({
						...Struct.pick(note, QUEUE_KEYS),
						author: Option.some(note.sourceLabel),
						coverRevision: Option.none(),
						image: Option.none(),
						issue: Option.none(),
						openUrl: Option.none(),
						status: 'ready',
						summary: '',
						url: Boolean.match(note.youtube, {
							onFalse: Option.none<string>,
							onTrue: Function.constant(Option.some('https://www.youtube.com'))
						})
					})
				),
			true
		),
		regenerate: (registry: AtomRegistry.AtomRegistry, id: NoteId) =>
			write(
				registry,
				Effect.flatMap(Client, call => call('notes.regenerate', {id}))
			),
		remove: (registry: AtomRegistry.AtomRegistry, id: NoteId, generation: number) =>
			write(
				registry,
				Effect.flatMap(Client, call => {
					if (!active(registry, generation)) return Effect.fail(NotesError.make({message: 'Sign in to delete a note.'}))
					return call('notes.remove', {id})
				})
			),
		savedSignOut: saved.signOut,
		searchAtom: (query: string) => queueAtom(query)
	}
})

export class StashReads extends Context.Service<StashReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/stash/reads/StashReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// What each host does on its own: share and open, read the clipboard, keep the draft, hand queued shares over and tell when the app comes back.
export class Device extends Context.Service<
	Device,
	{
		readonly committed?: Effect.Effect<void>
		readonly activation: Stream.Stream<void>
		readonly clipboard?: ClipboardOffers<Clipboard, NotesError>
		readonly narrow: () => boolean
		readonly openLink: (url: string) => Effect.Effect<void, NotesError>
		readonly drop?: (available: boolean) => Stream.Stream<CaptureOffer>
		readonly paste: Effect.Effect<Clipboard, NotesError>
		readonly savePdf?: (id: NoteId, bytes: Uint8Array) => Effect.Effect<void, NotesError>
		readonly savePhoto: (id: NoteId, jpeg: string) => Effect.Effect<boolean | void, NotesError>
		readonly readDraft: () => string
		readonly settleShares: Effect.Effect<readonly string[], NotesError>
		readonly share: (text: string) => Effect.Effect<void, NotesError>
		readonly writeDraft: (text: string) => void
	}
>()('@deslop/stash/reads/Device') {}

// Each time the app comes to the front, and once as it starts.
export const activated = Stream.unwrap(Effect.map(Device, device => device.activation))

export function dropped(available: boolean) {
	return Stream.unwrap(Effect.map(Device, device => device.drop?.(available) ?? Stream.empty))
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	Capture: {attempt: CaptureAttempt},
	Delete: {generation: Schema.Int, id: NoteId},
	OpenLink: {url: Schema.String},
	Regenerate: {id: NoteId},
	Share: {text: Schema.String}
})

// What the commands that act on the notes work with.
const services = Effect.all({device: Device, reads: StashReads, registry: AtomRegistry.AtomRegistry}, {concurrency: 1})

function problemText(cause: Cause.Cause<unknown>) {
	const error = Cause.squash(cause)
	if (Predicate.hasProperty(error, 'message') && Predicate.isString(error.message)) return error.message
	return 'Stash could not complete this action.'
}

type Services = Effect.Success<typeof services>

const sendCapture = Effect.fnUntraced(
	function* (use: Services, attempt: CaptureAttempt) {
		if (!use.reads.active(use.registry, attempt.generation)) {
			return yield* changedAccount
		}
		function text(value: string) {
			return use.reads.capture(use.registry, attempt.id, value, attempt.generation)
		}
		return yield* CaptureAttempt.match(attempt, {
			Compose: input => text(input.text),
			Paste: input =>
				Clipboard.match(input.input, {
					Link: link => text(link.text),
					Pdf: pdf =>
						use.device.savePdf?.(input.id, pdf.bytes) ??
						Effect.fail(NotesError.make({message: 'PDF capture is not available on this device.'})),
					Photo: photo => use.device.savePhoto(input.id, photo.jpeg)
				})
		})
	},
	Effect.timeoutOrElse({
		duration: '1 minute',
		orElse: () => NotesError.make({message: 'Stash did not confirm the save. Retry to finish or check it.'})
	})
)

// Runs what the person asked of a note, and answers with what went wrong, if anything.
export class Run extends Command.Service<Run>()('Stash/Run', {
	args: {action: Action},
	success: Schema.UndefinedOr(Schema.String)
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			services,
			use => request =>
				pipe(
					Action.match(request.action, {
						Capture: input => sendCapture(use, input.attempt),
						Delete: input => use.reads.remove(use.registry, input.id, input.generation),
						OpenLink: input => use.device.openLink(input.url),
						Regenerate: input => use.reads.regenerate(use.registry, input.id),
						Share: input => use.device.share(input.text)
					}),
					Effect.tap(changed => {
						if (changed === true) return use.device.committed ?? Effect.void
						return Effect.void
					}),
					Effect.matchCause({onFailure: problemText, onSuccess: Function.constUndefined})
				)
		)
	)
}

type CaptureRead = typeof CaptureRead.Type
const CaptureRead = Schema.Struct({input: Schema.optional(Clipboard), problem: Schema.optional(Schema.String)})
export const clipboardCaptureFields = {...CaptureRead.fields, generation: Schema.Int}

export function clipboardCaptures(generation: number) {
	return Stream.unwrap(
		Effect.map(services, use =>
			Stream.mapEffect(
				use.device.clipboard?.(
					generation,
					() =>
						use.reads.active(use.registry, generation) &&
						Option.isSome(AsyncResult.value(use.registry.get(use.reads.account)))
				) ?? Stream.empty,
				answer =>
					Effect.match(answer, {
						onFailure: error => ({generation, problem: error.message}),
						onSuccess: input => ({generation, input: Option.getOrUndefined(input)})
					})
			)
		)
	)
}

// Read the input before sending anything, so retry can send it again without rereading the clipboard or drag.
export class ReadPaste extends Command.Service<ReadPaste>()('Stash/ReadPaste', {
	args: {offer: Schema.optional(CaptureOffer)},
	success: CaptureRead
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Device,
			device => request =>
				pipe(
					request.offer?.read ?? device.paste,
					Effect.timeoutOrElse({
						duration: '1 minute',
						orElse: () => NotesError.make({message: 'The capture could not be read in time.'})
					}),
					Effect.matchCause({onFailure: cause => ({problem: problemText(cause)}), onSuccess: input => ({input})})
				)
		)
	)
}

// Hands over the shares the extension queued, once the account answers, and says what the server refused.
export class Wake extends Command.Service<Wake>()('Stash/Wake', {
	args: {refresh: Schema.Boolean},
	success: Schema.UndefinedOr(Schema.String)
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			services,
			use => request =>
				Effect.gen(function* () {
					if (request.refresh) use.registry.refresh(use.reads.account)

					if (
						Option.isNone(
							yield* Effect.option(AtomRegistry.getResult(use.registry, use.reads.account, {suspendOnWaiting: true}))
						)
					) {
						return undefined
					}
					return yield* Effect.match(use.device.settleShares, {
						onFailure: error => error.message,
						onSuccess: rejections =>
							pipe(
								Option.liftPredicate(rejections, Array.isReadonlyArrayNonEmpty),
								Option.map(Array.join('\n')),
								Option.getOrUndefined
							)
					})
				})
		)
	)
}

export class ReadDraft extends Command.Service<ReadDraft>()('Stash/ReadDraft', {args: {}, success: Schema.String}) {
	static readonly layer = this.toLayer(Effect.map(Device, device => () => Effect.sync(device.readDraft)))
}

export class StoreDraft extends Command.Service<StoreDraft>()('Stash/StoreDraft', {args: {text: Schema.String}}) {
	static readonly layer = this.toLayer(
		Effect.map(Device, device => request => Effect.sync(() => device.writeDraft(request.text)))
	)
}

// Back to the queue: one step in the history, or the queue itself when the note was the way in; `narrowOnly` leaves a wide screen, which shows both, where it is.
export class BackToQueue extends Command.Service<BackToQueue>()('Stash/BackToQueue', {
	args: {narrowOnly: Schema.Boolean}
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const device = yield* Device
			const back = yield* backOrHome(StashRoute.Home({search: {}}))
			return request => {
				if (request.narrowOnly && !device.narrow()) return Effect.void
				return back()
			}
		})
	)
}

// Stash's own part of what a host mounts on: its reads, and the commands that run on them and on the device.
export const layerStash = Layer.provideMerge(
	Layer.mergeAll(Run.layer, Wake.layer, ReadPaste.layer, ReadDraft.layer, StoreDraft.layer, BackToQueue.layer),
	StashReads.layer
)

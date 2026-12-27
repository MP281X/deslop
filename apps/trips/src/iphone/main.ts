import {Array, Effect, Inspectable, Layer, Option, Queue, Schema, Stream, pipe} from 'effect'

import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {Directory, File, Paths} from 'expo-file-system'

import {registerPhone} from '@deslop/components/native/app'
import {turned} from '@deslop/runtime/iphone/notifications'
import {keychainSession, layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {TripsApp} from '#app.ts'
import {layerTrips} from '#reads.ts'

import type {ActivitySnapshot} from '#activities/contract.ts'
import {Handset} from '#board/screen.ts'
import {nativeCall} from '#capture/screen.ts'
import type {ActivityModule} from '#capture/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {PushBundle} from '#push/contract.ts'
import {scheme, sessionKey, sessionService} from '#push/shared.ts'
import type {BookingDocument, DocumentId, TicketPage} from '#rides/contract.ts'
import {makeTickets} from '#tickets/screen.ts'
import {TicketCode} from '#tickets/shared.ts'
import {nativeWorkspace} from '#workspace/iphone.ts'

const scanner = requireNativeModule<{codes: (uri: string) => PromiseLike<unknown>}>('TripsTicket')
const trips = requireNativeModule<ActivityModule>('TripsActivity')

// The tickets of the board, kept whole in the app's own files.
const folder = new Directory(Paths.document, 'tickets')

const tickets = makeTickets({
	clear: () => {
		// The folder itself carries iOS's exclusion from backups.
		if (folder.exists) Array.forEach(folder.list(), file => file.delete())
	},
	list: () => (folder.exists ? Array.flatMap(folder.list(), entry => (entry instanceof File ? [entry.name] : [])) : []),
	remove: name => {
		const file = new File(folder, name)
		if (file.exists) file.delete()
	},
	rename: (from, to) => {
		new File(folder, from).rename(to)
	},
	size: name => {
		const file = new File(folder, name)
		return file.exists ? Option.some(file.size) : Option.none()
	},
	uri: name => new File(folder, name).uri,
	write: (name, bytes) => {
		folder.create({idempotent: true, intermediates: true})
		const file = new File(folder, name)
		file.create({overwrite: true})
		file.writeSync(bytes)
	}
})

// An app other than the two the server starts Live Activities on registers nothing.
const bundle = Schema.decodeUnknownOption(PushBundle)(trips.bundle)
const starts = Stream.callback<{value: unknown}>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			trips.addListener('activityToken', reply => {
				Queue.offerUnsafe(queue, reply)
			})
		),
		subscription => Effect.sync(() => subscription.remove())
	)
)

// A sign-out (no snapshot) always clears, even across a concurrent start.
function restore(snapshot: Option.Option<typeof ActivitySnapshot.Encoded>) {
	return nativeCall(
		() => trips.restoreActivities(Option.getOrUndefined(snapshot)),
		'iOS did not restore Live Activities.'
	)
}

const layerShell = layerIPhoneShell({
	// A sign-out takes the kept tickets and the Live Activities with the saved board.
	files: {
		clear: Effect.ensuring(
			tickets.clear,
			Effect.ignore(restore(Option.none()), {log: 'Warn', message: 'The Live Activities could not be ended'})
		),
		folder: folder.name
	},
	linkScheme: scheme,
	name: 'trips',
	notifications: true,
	...Option.match(bundle, {onNone: () => ({}), onSome: app => ({liveActivities: {bundle: app, tokens: starts}})}),
	replace: route => Option.isSome(targetOf(route)),
	route: TripsRoute,
	// The Keychain files the session in the build's first access group, which the share extension shares in a release build.
	store: keychainSession(sessionKey, {keychainService: sessionService})
})

const layerActions = Layer.succeed(Handset, {
	activation: turned('active'),
	keepDocuments: tickets.keep,
	leaving: turned('background'),
	openDocument: Effect.fn('Trips.openTicket')(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const uri = yield* tickets.open(id, read)
		yield* nativeCall(() => trips.openDocument(uri), 'The booking file could not be opened.')
	}),
	previewDocument: Effect.fnUntraced(function* <E>(
		id: DocumentId,
		read: Effect.Effect<BookingDocument, E>,
		_rendered: Effect.Effect<readonly TicketPage[], E>
	) {
		const uri = yield* tickets.open(id, read)
		return {pages: [], uri}
	}),
	restoreActivities: Option.map(bundle, app => ({
		bundle: app,
		show: (running: typeof ActivitySnapshot.Encoded) =>
			restore(Option.some(running)).pipe(
				// Scope keeps the error alone, which never says why iOS refused.
				Effect.tapError(error =>
					Effect.annotateCurrentSpan('reason', Inspectable.toStringUnknown(Option.getOrUndefined(error.cause)))
				),
				Effect.withSpan('Trips.showActivities')
			)
	})),
	// Looked for again on every return: a launch behind the locked screen may not read the folder yet.
	savedDocuments: Stream.merge(tickets.saved, Stream.drain(Stream.mapEffect(turned('active'), () => tickets.scan))),
	ticketCodes: Effect.fnUntraced(function* (ticket: {uri: string}) {
		return yield* pipe(
			nativeCall(() => scanner.codes(ticket.uri), 'Couldn’t read the ticket’s codes.'),
			Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(TicketCode))),
			Effect.tapError(() => Effect.logWarning('Ticket codes unavailable')),
			Effect.orElseSucceed(Array.empty<TicketCode>)
		)
	})
})

registerPhone(
	elements => TripsApp(elements, nativeWorkspace),
	Router.props(TripsRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(
				layerTrips,
				// The tickets already on the iPhone are known before the board first asks.
				layerActions.pipe(Layer.merge(Layer.effectDiscard(tickets.scan)), Layer.provideMerge(layerShell))
			)
		)
)

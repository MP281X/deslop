import {Array, Effect, Filter, Layer, Option, Queue, Schema, Stream, String, pipe} from 'effect'

import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {Directory, File, Paths} from 'expo-file-system'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {AppState, Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import type {RunningActivities} from '#activities/contract.ts'
import {Handset} from '#board/screen.ts'
import {nativeCall, decodeReply} from '#capture/screen.ts'
import type {ActivityModule} from '#capture/screen.ts'
import type {BookingDocument, DocumentId, TicketPage} from '#flights/contract.ts'
import {NativeShares, settledShares} from '#flights/screen.ts'
import type {ShareId} from '#flights/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {PushPhone} from '#push/screen.ts'
import {scheme, sessionKey, sessionService} from '#push/shared.ts'
import {makeTickets} from '#tickets/screen.ts'
import {TicketCode} from '#tickets/shared.ts'
import {nativeWorkspace} from '#workspace/iphone.ts'

const scanner = requireNativeModule<{codes: (uri: string) => PromiseLike<unknown>}>('TripsTicket')
const trips = requireNativeModule<ActivityModule>('TripsActivity')

// The tickets of the flights ahead, kept whole in the app's own files.
const folder = new Directory(Paths.document, 'tickets')

const tickets = makeTickets({
	clear: () => {
		if (folder.exists) for (const file of folder.list()) file.delete()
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

function listen(attach: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(attach), subscription => Effect.sync(() => subscription.remove()))
}

class ActivityToken extends Schema.Class<ActivityToken, {readonly brand: unique symbol}>('trips/ActivityToken')({
	value: Schema.String
}) {}

const activation = Stream.callback<void>(queue =>
	listen(() =>
		AppState.addEventListener('change', state => {
			if (state === 'active') Queue.offerUnsafe(queue, undefined)
		})
	)
)

const starts = Stream.filterMap(
	Stream.callback<unknown>(queue =>
		listen(() =>
			trips.addListener('activityToken', reply => {
				Queue.offerUnsafe(queue, reply)
			})
		)
	),
	Filter.fromPredicateOption(Schema.decodeUnknownOption(ActivityToken))
)

const layerShell = layerIPhoneShell({
	// A sign-out takes the kept tickets with the saved board.
	files: {clear: tickets.clear, folder: folder.name},
	link: (url: string) => {
		const app = `${scheme}://`
		if (!String.startsWith(url, app)) return Option.none()
		const path = String.slice(url, app.length)
		return Option.some({followed: Effect.void, path: String.startsWith(path, '/') ? path : `/${path}`})
	},
	linkScheme: scheme,
	name: 'trips',
	replace: route => Option.isSome(targetOf(route)),
	route: TripsRoute,
	// The Keychain files the session in the build's first access group, which the share extension shares in a release build.
	store: secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, sessionKey, {
		keychainService: sessionService
	})
})

const layerActions = Layer.succeed(Handset, {
	activation,
	checkDistance: Effect.fnUntraced(function* (point: Parameters<Handset['Service']['checkDistance']>[0]) {
		return yield* nativeCall(
			() => trips.checkDistance(point.latitude, point.longitude, point.name),
			'The distance could not be checked.'
		)
	}),
	clearDocuments: Effect.ignore(tickets.clear, {log: 'Warn', message: 'Could not clear offline tickets'}),
	keepDocuments: tickets.keep,
	openDocument: Effect.fn('Trips.openTicket')(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const uri = yield* tickets.open(id, read)
		yield* nativeCall(() => trips.openDocument(uri), 'The booking file could not be opened.')
	}),
	openUrl: Effect.fnUntraced(function* (url: string) {
		yield* nativeCall(() => Linking.openURL(url), 'The link could not be opened.')
	}),
	previewDocument: Effect.fnUntraced(function* <E>(
		id: DocumentId,
		read: Effect.Effect<BookingDocument, E>,
		_rendered: Effect.Effect<readonly TicketPage[], E>
	) {
		const uri = yield* tickets.open(id, read)
		return {pages: [], uri}
	}),
	push: Option.some({
		device: Effect.flatMap(
			nativeCall(() => trips.device(), 'iOS did not name this iPhone.'),
			decodeReply(PushPhone, 'iOS did not name this iPhone.')
		),
		starts
	}),
	restoreActivities: Option.some((running: typeof RunningActivities.Encoded) =>
		nativeCall(() => trips.restoreActivities(running), 'iOS did not show the Live Activity again.')
	),
	savedDocuments: tickets.saved,
	// The share sheet queues each booking in the app group; the app reads the queue and sends again what failed.
	shares: Option.some({
		drop: (id: ShareId) => nativeCall(() => trips.dropShare(id), 'The shared booking could not be removed.'),
		retry: (id: ShareId) => nativeCall(() => trips.retryShare(id), 'The shared booking could not be sent again.'),
		settle: nativeCall(() => trips.settleShares(), 'The shared bookings could not be read.').pipe(
			Effect.flatMap(decodeReply(NativeShares, 'The shared bookings could not be read.')),
			Effect.map(settledShares)
		)
	}),
	ticketCodes: Effect.fnUntraced(function* (ticket: {uri: string}) {
		return yield* pipe(
			nativeCall(() => scanner.codes(ticket.uri), 'Couldn’t read the ticket’s codes.'),
			Effect.flatMap(decodeReply(Schema.Array(TicketCode), 'Couldn’t read the ticket’s codes.')),
			Effect.tapError(() => Effect.logWarning('Ticket codes unavailable')),
			Effect.option,
			Effect.map(Option.getOrElse(Array.empty<TicketCode>))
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

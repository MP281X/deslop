import {Array, Effect, Filter, HashSet, Layer, Option, Queue, Record, Schema, Stream, String, Struct} from 'effect'

import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {Directory, File, Paths} from 'expo-file-system'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {AppState, Linking} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {SnapshotError} from '@deslop/runtime/client/snapshot'
import type {SnapshotEntry, SnapshotStorage} from '@deslop/runtime/client/snapshot'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import type {RunningActivities} from '#activities/contract.ts'
import {Handset} from '#board/screen.ts'
import {nativeCall, decodeReply} from '#capture/screen.ts'
import type {ActivityModule} from '#capture/screen.ts'
import {FlightsError} from '#flights/contract.ts'
import type {BookingDocument, DocumentId, DocumentMime} from '#flights/contract.ts'
import {SettledShares} from '#flights/screen.ts'
import type {ShareId} from '#flights/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {PushPhone} from '#push/screen.ts'
import {scheme, sessionKey, sessionService} from '#push/shared.ts'
import {nativeWorkspace} from '#workspace/iphone.ts'

const EXTENSIONS = {'application/pdf': 'pdf', 'image/jpeg': 'jpg'} satisfies Record.ReadonlyRecord<DocumentMime, string>
const TICKET_FAILED = 'The ticket could not be kept on this iPhone.'

// The tickets of the flights ahead, kept whole in the app's own files.
const tickets = new Directory(Paths.document, 'tickets')

const trips = requireNativeModule<ActivityModule>('TripsActivity')

function snapshotFileFor(entry: SnapshotEntry) {
	const name = `trips.snapshot.${entry}`
	function access<A>(use: (file: File) => A) {
		return Effect.try({catch: cause => SnapshotError.make({cause}), try: () => use(new File(Paths.document, name))})
	}
	return {
		read: access(file => {
			if (!file.exists) return Option.none()
			return Option.some(file.textSync())
		}),
		remove: access(file => {
			if (file.exists) file.delete()
		}),
		write: (text: string) =>
			access(file => {
				if (!file.exists) file.create()
				file.writeSync(text)
			})
	}
}

const snapshots = {
	read: entry => Effect.map(Effect.option(snapshotFileFor(entry).read), Option.flatten),
	// The kept tickets go with the saved board, as on sign-out.
	remove: entry =>
		Effect.andThen(
			snapshotFileFor(entry).remove,
			entry === 'copy'
				? Effect.try({
						catch: cause => SnapshotError.make({cause}),
						try: () => {
							if (tickets.exists) tickets.delete()
						}
					})
				: Effect.void
		),
	write: (entry, text) => snapshotFileFor(entry).write(text)
} satisfies SnapshotStorage

function ticketFiles(id: DocumentId) {
	return Array.map(Record.values(EXTENSIONS), extension => new File(tickets, `${id}.${extension}`))
}

// The kept file of a ticket, read from the server and written down first when the iPhone has none.
const keptTicket = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
	const kept = Array.findFirst(ticketFiles(id), Struct.get('exists'))
	if (Option.isSome(kept)) return kept.value
	const document = yield* read
	return yield* Effect.try({
		catch: cause => FlightsError.make({cause: Option.some(cause), message: TICKET_FAILED}),
		try: () => {
			tickets.create({idempotent: true, intermediates: true})
			const name = `${id}.${EXTENSIONS[document.mime]}`
			const partial = new File(tickets, `${name}.partial`)
			partial.create({overwrite: true})
			partial.writeSync(document.data)
			// Only a whole ticket carries its own name, so one cut off mid-write is never opened.
			partial.rename(name)
			return new File(tickets, name)
		}
	})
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
	snapshots,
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
	drop: Option.none(),
	keepDocuments: Effect.fnUntraced(
		function* <E>(ids: readonly DocumentId[], read: (id: DocumentId) => Effect.Effect<BookingDocument, E>) {
			const keep = HashSet.fromIterable(Array.flatMap(ids, id => Array.map(ticketFiles(id), Struct.get('name'))))
			yield* Effect.try({
				catch: cause => FlightsError.make({cause: Option.some(cause), message: TICKET_FAILED}),
				try: () => {
					if (!tickets.exists) return
					for (const entry of tickets.list()) if (!HashSet.has(keep, entry.name)) entry.delete()
				}
			})
			yield* Effect.forEach(ids, id => Effect.ignore(keptTicket(id, read(id)), {log: 'Warn', message: TICKET_FAILED}), {
				concurrency: 1,
				discard: true
			})
		},
		Effect.ignore({log: 'Warn', message: TICKET_FAILED})
	),
	openDocument: Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const file = yield* keptTicket(id, read)
		yield* nativeCall(() => trips.openDocument(file.uri), 'The booking file could not be opened.')
	}),
	openUrl: Effect.fnUntraced(function* (url: string) {
		yield* nativeCall(() => Linking.openURL(url), 'The link could not be opened.')
	}),
	paste: Stream.empty,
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
	// The share sheet queues each booking in the app group; the app reads the queue and sends again what failed.
	shares: Option.some({
		drop: (id: ShareId) => nativeCall(() => trips.dropShare(id), 'The shared booking could not be removed.'),
		retry: (id: ShareId) => nativeCall(() => trips.retryShare(id), 'The shared booking could not be sent again.'),
		settle: Effect.flatMap(
			nativeCall(() => trips.settleShares(), 'The shared bookings could not be read.'),
			decodeReply(SettledShares, 'The shared bookings could not be read.')
		)
	})
})

registerPhone(
	elements => TripsApp(elements, nativeWorkspace),
	Router.props(TripsRoute),
	app => Layer.provide(app, Layer.provideMerge(layerTrips, Layer.provideMerge(layerActions, layerShell)))
)

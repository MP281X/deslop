import {Array, Effect, Layer, Option, Queue, Schema, Stream, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {Directory, File, Paths} from 'expo-file-system'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {AppState} from 'react-native'
import type {AppStateStatus} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {Shell} from '@deslop/runtime/client/shell'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {TripsApp} from '#app.ts'
import {layerTrips} from '#reads.ts'

import type {RunningActivities} from '#activities/contract.ts'
import {Handset} from '#board/screen.ts'
import {nativeCall, decodeReply} from '#capture/screen.ts'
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

function turned(to: AppStateStatus) {
	return Stream.callback<void>(queue =>
		listen(() =>
			AppState.addEventListener('change', state => {
				if (state === to) Queue.offerUnsafe(queue, undefined)
			})
		)
	)
}

// An app other than the two the server starts Live Activities on registers nothing.
const bundle = Schema.decodeUnknownOption(PushBundle)(trips.bundle)
const starts = Stream.callback<{value: unknown}>(queue =>
	listen(() =>
		trips.addListener('activityToken', reply => {
			Queue.offerUnsafe(queue, reply)
		})
	)
)

// There while this iPhone was last let in by a session. One let in by the tailnet alone is refused each time it leaves it, and still needs its Live Activity and the alerts on it; a session left in the Keychain may have ended, so it does not tell the two apart.
const signedIn = new File(Paths.document, 'signed-in')

const endActivities = Effect.gen(function* () {
	if (signedIn.exists) yield* nativeCall(() => trips.restoreActivities([]), 'iOS kept the Live Activity.')
})

const layerShell = layerIPhoneShell({
	// A sign-out takes the kept tickets and the Live Activities with the saved board.
	files: {
		clear: Effect.ensuring(
			tickets.clear,
			Effect.ignore(endActivities, {log: 'Warn', message: 'The Live Activities could not be ended'})
		),
		folder: folder.name
	},
	linkScheme: scheme,
	name: 'trips',
	...Option.match(bundle, {onNone: () => ({}), onSome: app => ({liveActivities: {bundle: app, tokens: starts}})}),
	replace: route => Option.isSome(targetOf(route)),
	route: TripsRoute,
	// The Keychain files the session in the build's first access group, which the share extension shares in a release build.
	store: secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, sessionKey, {
		keychainService: sessionService
	})
})

const layerSignedIn = Layer.effectDiscard(
	Effect.gen(function* () {
		const shell = yield* Shell
		yield* Atom.toStream(shell.account).pipe(
			Stream.filter(AsyncResult.isSuccess),
			Stream.runForEach(account =>
				Effect.ignoreCause(
					Effect.sync(() => {
						if (account.value.signOut) signedIn.create({overwrite: true})
						else if (signedIn.exists) signedIn.delete()
					}),
					{log: 'Warn', message: 'Who let this iPhone in could not be noted'}
				)
			),
			Effect.forkScoped
		)
	})
)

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
		show: (running: typeof RunningActivities.Encoded) =>
			nativeCall(() => trips.restoreActivities(running), 'iOS did not show the Live Activity again.')
	})),
	// Looked for again on every return: a launch behind the locked screen may not read the folder yet.
	savedDocuments: Stream.merge(tickets.saved, Stream.drain(Stream.mapEffect(turned('active'), () => tickets.scan))),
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
				layerActions.pipe(
					Layer.merge(Layer.effectDiscard(tickets.scan)),
					Layer.merge(layerSignedIn),
					Layer.provideMerge(layerShell)
				)
			)
		)
)

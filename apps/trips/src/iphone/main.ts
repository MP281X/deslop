// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Filter, Layer, MutableRef, Option, Queue, Schema, Stream, String} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {File, Paths} from 'expo-file-system'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	requestPermissionsAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'

import {SnapshotError} from '@deslop/runtime/client/snapshot'
import type {SnapshotEntry, SnapshotStorage} from '@deslop/runtime/client/snapshot'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'
import {layerOtlp} from '@deslop/runtime/shared/telemetry'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import {Handset} from '#board/screen.ts'
import type {Tap} from '#board/screen.ts'
import {nativeCall, decodeReply, modal, clipboard, chooseTicket} from '#capture/screen.ts'
import type {ActivityModule} from '#capture/screen.ts'
import {FlightId} from '#flights/contract.ts'
import {TripsRoute, flightRoute, targetOf} from '#itinerary/contract.ts'
import {PushPhone} from '#push/screen.ts'
import {scheme, sessionKey, sessionService} from '#push/shared.ts'
import {nativeWorkspace} from '#workspace/iphone.ts'

const origins = iphoneOrigins('trips')

if (new URL(origins.appOrigin).hostname === 'trips.mp281x.xyz') {
	Atom.runtime.addGlobalLayer(
		Layer.provide(
			layerOtlp('@deslop/trips-ios', 'https://scope.mp281x.xyz', 'mobile', '0.1.0', Option.none()),
			FetchHttpClient.layer
		)
	)
}

function snapshotFile(name: string) {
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

function snapshotFileFor(entry: SnapshotEntry) {
	return snapshotFile(`trips.snapshot.${entry}`)
}

const snapshots = {
	read: entry => Effect.map(Effect.option(snapshotFileFor(entry).read), Option.flatten),
	remove: entry => snapshotFileFor(entry).remove,
	write: (entry, text) => snapshotFileFor(entry).write(text)
} satisfies SnapshotStorage

// The older files held the full account and passenger records. They are never read.
const removeOldCopy = Layer.effectDiscard(
	Effect.asVoid(
		Effect.all([snapshotFile('account.json').remove, snapshotFile('flights.json').remove], {
			concurrency: 1,
			mode: 'result'
		})
	)
)

function listen(attach: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(attach), subscription => Effect.sync(() => subscription.remove()))
}

type AlertPermission = typeof AlertPermission.Type
const AlertPermission = Schema.Struct({granted: Schema.Boolean})

type AlertToken = typeof AlertToken.Type
const AlertToken = Schema.Struct({data: Schema.String, type: Schema.Literal('ios')})

type ActivityToken = typeof ActivityToken.Type
const ActivityToken = Schema.Struct({value: Schema.String})

const activation = Stream.callback<void>(queue =>
	listen(() =>
		AppState.addEventListener('change', state => {
			if (state === 'active') Queue.offerUnsafe(queue, undefined)
		})
	)
)

const alerts = Stream.callback<{value: string}>(
	Effect.fnUntraced(function* (queue) {
		const updates = MutableRef.make(0)
		const allowed = MutableRef.make(false)
		yield* listen(() =>
			addPushTokenListener(reply => {
				if (!MutableRef.get(allowed)) return
				const alert = Option.getOrUndefined(Schema.decodeUnknownOption(AlertToken)(reply))
				if (alert !== undefined) {
					MutableRef.incrementAndGet(updates)
					Queue.offerUnsafe(queue, {value: alert.data})
				}
			})
		)
		const read = Effect.gen(function* () {
			const permissionError = 'Notifications could not be requested.'
			const permission = yield* Effect.flatMap(
				modal.withPermit(nativeCall(requestPermissionsAsync, permissionError)),
				decodeReply(AlertPermission, permissionError)
			)
			MutableRef.set(allowed, permission.granted)
			if (!permission.granted) return
			const observed = MutableRef.get(updates)
			const token = yield* nativeCall(() => getDevicePushTokenAsync(), 'The iPhone could not register for push.')
			if (observed !== MutableRef.get(updates)) return
			const alert = Schema.decodeUnknownOption(AlertToken)(token)
			if (Option.isSome(alert)) yield* Queue.offer(queue, {value: alert.value.data})
		})
		yield* Stream.make(undefined).pipe(
			Stream.concat(activation),
			Stream.runForEach(() => Effect.ignore(read, {log: 'Warn', message: 'The notification token could not be read'}))
		)
	})
)

const starts = Stream.filterMap(
	Stream.callback<unknown>(queue =>
		listen(() =>
			requireNativeModule<ActivityModule>('TripsActivity').addListener('activityToken', reply => {
				Queue.offerUnsafe(queue, reply)
			})
		)
	),
	Filter.fromPredicateOption(Schema.decodeUnknownOption(ActivityToken))
)

type Payload = typeof Payload.Type
// Expo exposes the APNs userInfo.body dictionary as content.data.
const Payload = Schema.Struct({flightId: FlightId})

function tapOf(response: NotificationResponse) {
	return Option.map(Schema.decodeUnknownOption(Payload)(response.notification.request.content.data), item => {
		clearLastNotificationResponse()

		return {route: flightRoute(item.flightId)} satisfies Tap
	})
}

const notifications = Stream.callback<Tap>(
	Effect.fnUntraced(function* (queue) {
		yield* listen(() =>
			addNotificationResponseReceivedListener(response => {
				const tap = Option.getOrUndefined(tapOf(response))
				if (tap !== undefined) Queue.offerUnsafe(queue, tap)
			})
		)
		const initial = getLastNotificationResponse()
		if (initial !== null) Option.map(tapOf(initial), tap => Queue.offerUnsafe(queue, tap))
	})
)

const App = TripsApp(Native.vocabulary, nativeWorkspace)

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
	clipboard: Option.some(clipboard),
	committed: Option.some(
		Effect.ignore(
			nativeCall(() => notificationAsync(NotificationFeedbackType.Success), 'Haptic unavailable'),
			{log: 'Warn', message: 'iOS could not play the success cue'}
		)
	),
	drop: Option.none(),
	notifications,
	openDocument: document =>
		Effect.asVoid(
			nativeCall(
				() =>
					requireNativeModule<ActivityModule>('TripsActivity').openDocument(
						Schema.encodeSync(Schema.Uint8ArrayFromBase64)(document.data),
						`ticket-${document.id}.${document.mime === 'application/pdf' ? 'pdf' : 'jpg'}`
					),
				'The booking file could not be opened.'
			)
		),
	openUrl: url => Effect.asVoid(nativeCall(() => Linking.openURL(url), 'The link could not be opened.')),
	paste: Stream.empty,
	pick: chooseTicket,
	push: Option.some({
		alerts,
		device: Effect.flatMap(
			nativeCall(() => requireNativeModule<ActivityModule>('TripsActivity').device(), 'iOS did not name this iPhone.'),
			decodeReply(PushPhone, 'iOS did not name this iPhone.')
		),
		starts
	})
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(TripsRoute)),
		Layer.provideMerge(layerTrips, Layer.provideMerge(layerActions, Layer.mergeAll(layerShell, removeOldCopy)))
	)
)

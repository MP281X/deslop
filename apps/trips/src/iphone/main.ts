import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {
	Array,
	Boolean,
	Effect,
	Filter,
	Function,
	Layer,
	MutableRef,
	Option,
	Queue,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Atom} from 'effect/reactivity'
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {File, Paths} from 'expo-file-system'
import {notificationAsync, NotificationFeedbackType} from 'expo-haptics'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	requestPermissionsAsync,
	setNotificationCategoryAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {Alert} from 'react-native'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'

import type {PaneLeaf} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {hues, palettes} from '@deslop/components/styles'
import {SnapshotError} from '@deslop/runtime/client/snapshot'
import type {SnapshotEntry, SnapshotStorage} from '@deslop/runtime/client/snapshot'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'
import {layerOtlp} from '@deslop/runtime/shared/telemetry'

import {TripsApp} from '#app'
import {Workspace, bookingAction, bookingSheet} from '#view'

import {Handset} from '#board/screen.ts'
import type {Tap} from '#board/screen.ts'
import {activity, nativeCall, decodeReply, modal, clipboard, chooseTicket} from '#capture/screen.ts'
import {bookingText} from '#capture/view.ts'
import {FlightId, Place, bookingInstructions} from '#flights/contract.ts'
import type {TravelMinutes} from '#flights/contract.ts'
import {importButton} from '#flights/screen.ts'
import {directionsTo, rideTo, travelLabel} from '#flights/shared.ts'
import {TripsRoute, flightRoute, targetOf} from '#itinerary/contract.ts'
import {AirportPrompt} from '#itinerary/screen.ts'
import {indexed, flightRail, type TripsUi} from '#itinerary/view.ts'
import {flightTimeline} from '#pass/view.ts'
import {PushPhone} from '#push/screen.ts'
import {keychainGroup, scheme, sessionKey, sessionService} from '#push/shared.ts'

const PROMPT_MINUTES = [30, 45, 60, 90, 120, 150, 180]

type H = Native.H<never>
type Content = PaneLeaf<Native.NoTextInput<never>>

const origins = iphoneOrigins('trips')

if (new URL(origins.appOrigin).hostname === 'trips.mp281x.xyz') {
	Atom.runtime.addGlobalLayer(layerOtlp('@deslop/trips-ios', 'https://scope.mp281x.xyz', 'mobile', '0.1.0'))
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

const front = Effect.suspend(() => {
	if (AppState.currentState === 'active') return Effect.void
	return Effect.asVoid(Stream.runHead(activation))
})

const airportPrompt = Layer.succeed(AirportPrompt, {
	ask: question =>
		modal.withPermit(
			Effect.andThen(
				front,
				Effect.uninterruptible(
					Effect.callback<Option.Option<TravelMinutes>>(resume => {
						Alert.alert(
							`How long does it take to get to ${question.city} airport?`,
							`Trips tells you when to leave for flights from ${question.airport}: an hour before departure at the airport, less this trip.`,
							[
								...Array.map(PROMPT_MINUTES, minutes => ({
									onPress: () => resume(Effect.succeedSome(minutes)),
									text: travelLabel(minutes)
								})),
								{
									onPress: () => {
										resume(Effect.succeedNone)
									},
									style: 'cancel',
									text: 'Not Now'
								}
							]
						)
					})
				)
			)
		),
	ready: modal.withPermit(front)
})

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
			yield* nativeCall(
				() =>
					setNotificationCategoryAsync('leave', [
						{buttonTitle: 'Directions', identifier: 'directions', options: {opensAppToForeground: true}},
						{buttonTitle: 'Uber', identifier: 'uber', options: {opensAppToForeground: true}}
					]),
				'The Leave now actions could not be set up.'
			)
			const observed = MutableRef.get(updates)
			const token = yield* nativeCall(() => getDevicePushTokenAsync(), 'The iPhone could not register for push.')
			if (observed !== MutableRef.get(updates)) return
			yield* Option.match(Schema.decodeUnknownOption(AlertToken)(token), {
				onNone: () => Effect.void,
				onSome: alert => Queue.offer(queue, {value: alert.data})
			})
		})
		yield* pipe(
			Stream.make(undefined),
			Stream.concat(activation),
			Stream.runForEach(() => Effect.ignore(read, {log: 'Warn', message: 'The notification token could not be read'}))
		)
	})
)

const starts = Stream.filterMap(
	Stream.callback<unknown>(queue =>
		listen(() =>
			activity().addListener('activityToken', reply => {
				Queue.offerUnsafe(queue, reply)
			})
		)
	),
	Filter.fromPredicateOption(Schema.decodeUnknownOption(ActivityToken))
)

type Payload = typeof Payload.Type
// Expo exposes the APNs userInfo.body dictionary as content.data.
const Payload = Schema.Struct({flightId: FlightId, place: Schema.optionalKey(Place)})

function tapOf(response: NotificationResponse) {
	return Option.map(Schema.decodeUnknownOption(Payload)(response.notification.request.content.data), item => {
		clearLastNotificationResponse()

		return {
			route: flightRoute(item.flightId),
			url: Option.flatMap(Option.fromUndefinedOr(item.place), place => {
				if (response.actionIdentifier === 'directions') return Option.some(directionsTo(place))
				if (response.actionIdentifier === 'uber') return rideTo(place)
				return Option.none<string>()
			})
		} satisfies Tap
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
const system = expoUi(expoUiPackage.version)

const App = TripsApp(Native.vocabulary, (host, workspace) =>
	NativeTheme(host, appearance => {
		const styles = nativeStyles(appearance)
		const components = nativeComponents<never>({hue: hues.trips, scheme: appearance})
		return Workspace(host, workspace, {
			...components,
			booking: (h, screen) => ({
				...bookingSheet<Content>(
					screen,
					[
						bookingText(h, system, screen),
						components.caption(h, bookingInstructions),
						components.button(h, {disabled: screen.pending, label: 'Choose an image or PDF', press: screen.choose}),
						...Array.fromOption(Option.map(Option.fromUndefinedOr(screen.error), text => components.notice(h, text)))
					],
					[components.button(h, {disabled: screen.pending, label: 'Cancel', press: screen.cancel})]
				),
				height: 0.6,
				toolbar: {
					actions: [
						{
							disabled: screen.submitDisabled,
							id: 'import',
							label: importButton(screen.retryImport, bookingAction(screen.pending)),
							symbol: 'checkmark'
						}
					],
					choose: (el, event) => screen.submit(el, event)
				}
			}),
			posture: (_h, pass) => pass,
			stage: (h, options, report, tracker) => {
				const alert = report ?? tracker.notice
				const message = alert ?? workspace.importNotice
				return h.view.style({flex: 1}).children(
					ListDetail<never, never>(h, flightRail(options), appearance, system, {
						accent: palettes[appearance].accent.trips,
						hideInitialPlaceholder: workspace.hideInitialPlaceholder,
						...(options.sheet?.open !== true &&
							workspace.board !== undefined &&
							Schema.is(FlightId)(options.selection.id) && {
								handoff: {
									title: workspace.board.title,
									url: origins.appOrigin + TripsRoute.print(flightRoute(options.selection.id))
								}
							}),
						...(tracker.enabled && options.list.state.state !== 'loading' && {refresh: tracker}),
						scrollRows: true
					}),
					message !== undefined &&
						h.text
							.style({
								...styles.body,
								backgroundColor: styles.control.backgroundColor,
								bottom: 16,
								left: 16,
								...(tracker.notice !== undefined && {maxWidth: '90%'}),
								padding: 10,
								position: 'absolute'
							})
							.prop(
								'accessibilityRole',
								Boolean.match(alert === undefined, {
									onFalse: Function.constant('alert'),
									onTrue: Function.constant('text')
								})
							)
							.children(message)
				)
			},
			timeline: (h, pass, notices) => flightTimeline(h, components, pass, notices)
		} satisfies TripsUi<H, Content, View.Content<never>>)
	})
)

const layerShell = layerIPhoneShell({
	link: (url: string) => {
		const app = `${scheme}://`
		if (!String.startsWith(url, app)) return Option.none()
		const path = String.slice(url, app.length)
		return Option.some({
			followed: Effect.void,
			path: pipe(path, String.startsWith('/'), Boolean.match({onFalse: () => `/${path}`, onTrue: () => path}))
		})
	},
	linkScheme: scheme,
	name: 'trips',
	replace: route => targetOf(route) !== undefined,
	route: TripsRoute,
	snapshots,
	store: secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, sessionKey, {
		accessGroup: keychainGroup,
		keychainService: sessionService
	})
})

const layerActions = Layer.succeed(Handset, {
	activation,
	clipboard,
	committed: Effect.ignore(
		nativeCall(() => notificationAsync(NotificationFeedbackType.Success), 'Haptic unavailable'),
		{log: 'Warn', message: 'iOS could not play the success cue'}
	),
	notifications,
	openUrl: url => Effect.asVoid(nativeCall(() => Linking.openURL(url), 'The link could not be opened.')),
	paste: Stream.empty,
	pick: chooseTicket,
	push: Option.some({
		alerts,
		device: Effect.flatMap(
			nativeCall(() => activity().device(), 'iOS did not name this iPhone.'),
			decodeReply(PushPhone, 'iOS did not name this iPhone.')
		),
		starts
	}),
	reopenDefault: Effect.gen(function* () {
		if (getLastNotificationResponse() !== null) return false
		return (yield* Effect.promise(() => Linking.getInitialURL())) === null
	})
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(TripsRoute)),
		Layer.provideMerge(
			indexed,
			Layer.provideMerge(layerActions, Layer.mergeAll(airportPrompt, layerShell, removeOldCopy))
		)
	)
)

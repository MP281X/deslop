import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {
	Array,
	Boolean,
	Effect,
	Filter,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Queue,
	Schema,
	Semaphore,
	Stream,
	String,
	pipe
} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Atom} from 'effect/reactivity'
import {requireNativeModule} from 'expo'
import {getImageAsync, getStringAsync} from 'expo-clipboard'
import {File, Paths} from 'expo-file-system'
import {ImageManipulator, SaveFormat} from 'expo-image-manipulator'
import type {ImageRef} from 'expo-image-manipulator'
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
import {ListDetail, nativeControls} from '@deslop/components/native'
import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SnapshotError} from '@deslop/runtime/client/snapshot'
import type {SnapshotEntry, SnapshotStorage} from '@deslop/runtime/client/snapshot'
import {secureSession} from '@deslop/runtime/iphone/session'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'
import {layerOtlp} from '@deslop/runtime/shared/telemetry'

import {TripsApp} from '#app'
import {Handset, PushPhone, layerTrips} from '#reads'
import type {Tap} from '#reads'
import {Workspace, bookingAction, bookingSheet} from '#view'
import type {TripsUi} from '#view'

import {
	FlightId,
	FlightsError,
	Place,
	TicketSource,
	bookingInstructions,
	readTicketFile,
	rejectBookingLink
} from '#flights/contract.ts'
import type {TravelMinutes} from '#flights/contract.ts'
import {finishBookingImage, importButton, offerTicket} from '#flights/screen.ts'
import type {TicketSelection} from '#flights/screen.ts'
import {directionsTo, rideTo, travelLabel} from '#flights/shared.ts'
import {TripsRoute, flightRoute, targetOf} from '#itinerary/contract.ts'
import {AirportPrompt} from '#itinerary/screen.ts'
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

type ActivityModule = {
	clipboardMetadata: (classify: boolean, answered?: string) => PromiseLike<unknown>
	device: () => PromiseLike<unknown>
	addListener: (event: 'activityToken', callback: (reply: unknown) => void) => {remove: () => void}
}

function activity() {
	return requireNativeModule<ActivityModule>('TripsActivity')
}

function nativeCall<A>(read: () => PromiseLike<A>, message: string) {
	return Effect.tryPromise({catch: cause => FlightsError.make({cause, message}), try: read})
}

function decodeReply<S extends Schema.ConstraintDecoder<unknown>>(schema: S, message: string) {
	return (reply: unknown) =>
		Effect.mapError(Schema.decodeUnknownEffect(schema)(reply), cause => FlightsError.make({cause, message}))
}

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

// The travel question and notification consent never present over each other.
const modal = Semaphore.makeUnsafe(1)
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

const alerts = Stream.callback<{value: string}>(queue =>
	Effect.gen(function* () {
		const updates = MutableRef.make(0)
		const allowed = MutableRef.make(false)
		yield* listen(() =>
			addPushTokenListener(reply => {
				if (!MutableRef.get(allowed)) return
				Option.map(Schema.decodeUnknownOption(AlertToken)(reply), alert => {
					MutableRef.incrementAndGet(updates)
					Queue.offerUnsafe(queue, {value: alert.data})
				})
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

// A tapped notification opens its flight, and its action the way to the airport.
function tapOf(response: NotificationResponse) {
	return Option.map(Schema.decodeUnknownOption(Payload)(response.notification.request.content.data), item => {
		clearLastNotificationResponse()
		function url() {
			if (item.place === undefined) return Option.none<string>()
			if (response.actionIdentifier === 'directions') return Option.some(directionsTo(item.place))
			if (response.actionIdentifier === 'uber') return rideTo(item.place)
			return Option.none<string>()
		}
		return {route: flightRoute(item.flightId), url: url()} satisfies Tap
	})
}

const notifications = Stream.callback<Tap>(queue =>
	Effect.gen(function* () {
		yield* listen(() =>
			addNotificationResponseReceivedListener(response => {
				Option.map(tapOf(response), tap => Queue.offerUnsafe(queue, tap))
			})
		)
		const initial = getLastNotificationResponse()
		if (initial !== null) Option.map(tapOf(initial), tap => Queue.offerUnsafe(queue, tap))
	})
)

function readImage<A>(run: () => PromiseLike<A>) {
	return Effect.tryPromise({
		catch: cause => FlightsError.make({cause, message: 'The booking image could not be read.'}),
		try: run
	})
}

type ImageSize = typeof ImageSize.Type
const ImageSize = Schema.Struct({height: Schema.Finite, width: Schema.Finite})
type FileLocation = typeof FileLocation.Type
const FileLocation = Schema.Struct({uri: Schema.String})
type PickedFile = typeof PickedFile.Type
const PickedFile = Schema.Union([
	Schema.Struct({canceled: Schema.Literal(false), result: Schema.instanceOf(File)}),
	Schema.Struct({canceled: Schema.Literal(true), result: Schema.Null})
])
type FileDetails = typeof FileDetails.Type
const FileDetails = Schema.Struct({size: Schema.Finite, type: Schema.String, uri: Schema.String})

// Match the web picker: at most 1800 px on the long side.
const fitted = Effect.fnUntraced(function* (source: ImageRef) {
	const dimensions = yield* decodeReply(ImageSize, 'The booking image could not be read.')(source)
	if (Number.max(dimensions.width, dimensions.height) <= 1800) return source
	const size = Boolean.match(dimensions.width >= dimensions.height, {
		onFalse: () => ({height: 1800}),
		onTrue: () => ({width: 1800})
	})
	return yield* readImage(() => ImageManipulator.manipulate(source).resize(size).renderAsync())
})

const bookingJpeg = Effect.fnUntraced(function* (uri: string) {
	const image = yield* fitted(yield* readImage(() => ImageManipulator.manipulate(uri).renderAsync()))
	return yield* finishBookingImage(
		Effect.acquireUseRelease(
			pipe(
				readImage(() => image.saveAsync({compress: 0.88, format: SaveFormat.JPEG})),
				Effect.flatMap(decodeReply(FileLocation, 'The booking image could not be read.')),
				Effect.map(saved => new File(saved.uri))
			),
			file => readImage(() => file.bytes()),
			file =>
				Effect.ignore(
					Effect.try({
						catch: cause => FlightsError.make({cause, message: 'The temporary image could not be deleted.'}),
						try: () => file.delete()
					}),
					{log: 'Warn', message: 'Trips could not delete its temporary booking image'}
				)
		)
	)
})

const clipboard = clipboardOffers<TicketSource, FlightsError>({
	confirm: 'Add',
	modal,
	question: kind =>
		Boolean.match(kind === 'image', {
			onFalse: Function.constant('Add copied booking text?'),
			onTrue: Function.constant('Add copied booking screenshot?')
		}),
	read: kind =>
		Effect.gen(function* () {
			if (kind === 'image') {
				const image = yield* nativeCall(
					() => getImageAsync({format: 'png'}),
					'The copied screenshot could not be read.'
				)
				if (image === null) return Option.none()
				return Option.some(
					yield* Effect.mapError(TicketSource.cases.image.makeEffect({image: yield* bookingJpeg(image.data)}), cause =>
						FlightsError.make({cause, message: 'Choose an image up to 4 MB.'})
					)
				)
			}
			const text = String.trim(yield* nativeCall(getStringAsync, 'The copied booking text could not be read.'))
			if (String.isEmpty(text)) return Option.none()
			yield* Effect.mapError(rejectBookingLink(text), cause =>
				FlightsError.make({cause, message: 'Copy booking text, not a link.'})
			)
			return Option.some(
				yield* Effect.mapError(TicketSource.cases.text.makeEffect({text}), cause =>
					FlightsError.make({cause, message: 'Paste booking text, up to 60,000 characters.'})
				)
			)
		}),
	revision: clipboardRevision((classify, answered) => activity().clipboardMetadata(classify, answered))
})

const chooseTicket = Effect.gen(function* () {
	const message = 'The booking file could not be opened.'
	const picked = yield* Effect.flatMap(
		nativeCall(() => File.pickFileAsync({mimeTypes: ['image/*', 'application/pdf']}), message),
		decodeReply(PickedFile, message)
	)
	if (picked.canceled) return Option.none<TicketSelection>()
	const file = picked.result
	return Option.some(
		offerTicket(
			Effect.flatMap(decodeReply(FileDetails, message)(file), details =>
				readTicketFile(details, {
					image: bookingJpeg(details.uri),
					imageError: 'The booking image could not be read.',
					pdf: nativeCall(() => file.bytes(), 'The booking PDF could not be read.')
				})
			)
		)
	)
})

const system = expoUi(expoUiPackage.version)

function drawing(appearance: Scheme, notice?: string) {
	const styles = nativeStyles(appearance)
	const components = nativeComponents<never>({hue: hues.trips, scheme: appearance})
	const control = nativeControls({disabledOpacity: 0.55, scheme: appearance}).Button
	return {
		...components,
		booking: (h, screen) => {
			const cancel = screen.cancel(screen.cancel(h.view, 'press'), 'accessibilityTap')
			const submit = screen.submit(screen.submit(h.view, 'press'), 'accessibilityTap')
			const choose = screen.choose(screen.choose(h.view, 'press'), 'accessibilityTap')
			const sheet = bookingSheet<Content>(
				screen,
				h.view.style({alignItems: 'stretch', gap: 12}).children(
					h.text.style(styles.body).children(bookingInstructions),
					screen
						.text(h.input, 'input')
						.style({
							...styles.body,
							backgroundColor: styles.frame.backgroundColor,
							borderRadius: 8,
							minHeight: 96,
							padding: 10
						})
						.prop('value', screen.pastedText)
						.prop('editable', !screen.pending)
						.prop('multiline', true)
						.prop('placeholderTextColor', styles.line.color)
						.prop('accessibilityLabel', 'Paste booking text')
						.prop('placeholder', 'Paste booking text'),
					screen.error !== undefined &&
						h.text.style(styles.body).prop('accessibilityRole', 'alert').children(screen.error),
					control(h, choose, 'Choose an image or PDF', screen.pending)
				),
				[
					control(h, cancel, 'Cancel', screen.pending),
					control(h, submit, importButton(screen.retryImport, bookingAction(screen.pending)), screen.submitDisabled)
				]
			)
			return {...sheet, height: 0.6}
		},
		posture: (_h, pass) => pass,
		stage: (h, options, report, tracker) => {
			const alert = report ?? tracker.notice
			const message = alert ?? notice
			return h.view.style({flex: 1}).children(
				ListDetail<never, never>(h, options, appearance, system, {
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
		}
	} satisfies TripsUi<H, Content, View.Content<never>>
}

const App = TripsApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, appearance => Workspace(h, screen, drawing(appearance, screen.importNotice)))
)

// The Trips link an iPhone follows besides its web address, which names the page right after the scheme.
function tripsLink(url: string) {
	const app = `${scheme}://`
	if (!String.startsWith(app)(url)) return Option.none()
	const path = String.slice(app.length)(url)
	return Option.some({
		followed: Effect.void,
		path: Boolean.match(String.startsWith('/')(path), {onFalse: () => `/${path}`, onTrue: () => path})
	})
}

const layerShell = layerIPhoneShell({
	link: tripsLink,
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

// The iPhone registers its tokens and opens links in Safari or the apps.
const layerActions = Layer.succeed(Handset, {
	activation,
	clipboard,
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
			layerTrips,
			Layer.provideMerge(layerActions, Layer.mergeAll(airportPrompt, layerShell, removeOldCopy))
		)
	)
)

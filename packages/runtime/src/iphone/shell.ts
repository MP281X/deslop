import {Native} from '@effect/ui-native'
import {AppState} from '@effect/ui-native/kit'

import {Context, Effect, Fiber, Layer, MutableRef, Option, Predicate, Stream, String, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {Query, Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {openAuthSessionAsync} from 'expo-web-browser'
import {fetch} from 'expo/fetch'
import WebSocket from 'react-native/Libraries/WebSocket/WebSocket'

import {iphoneRouter} from '@deslop/components/native/router'

import {layerSocketProtocol} from '#client/protocol.ts'
import {Shell, layerShell} from '#client/shell.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {noteLeaving, registerNotifications, turned} from '#iphone/notifications.ts'
import type {ActivityTokens} from '#iphone/notifications.ts'
import {iphoneSession} from '#iphone/session.ts'
import type {IPhoneSessionStore} from '#iphone/session.ts'
import {layerIPhoneTelemetry} from '#iphone/telemetry.ts'
import {layerUpdates} from '#iphone/updates.ts'
import {iphoneOrigins} from '#shared/origins.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

// Before a place the person left, which any link goes over; a restart's own has none.
const LEFT = '~'

declare type DeviceModule = {
	addListener: (event: 'reconnected', listener: () => void) => {remove: () => void}
	clearKeptPictures: () => PromiseLike<void>
	mayRestart: () => PromiseLike<boolean>
	prepareOfflineFiles: (folder: string) => PromiseLike<void>
	readSnapshot: (app: string, entry: SnapshotEntry) => PromiseLike<string | null>
	reloadWidgets: () => PromiseLike<void>
	writeSnapshot: (app: string, entry: SnapshotEntry, text?: string) => PromiseLike<void>
}

const device = requireNativeModule<DeviceModule>('DeslopComponents')

// What this iPhone keeps for the app.
function kept<A>(ask: () => PromiseLike<A>) {
	return Effect.tryPromise({catch: cause => SnapshotError.make({cause}), try: ask})
}

// Asks as the app starts, beside where it opens. The first to want the answer takes that one, unless `drop` came before.
const askEarly = Effect.fnUntraced(function* <A, E>(ask: Effect.Effect<A, E>) {
	const early = MutableRef.make(Option.some(yield* Effect.forkScoped(ask)))
	return {
		answer: Effect.suspend(() =>
			pipe(early, MutableRef.getAndSet(Option.none()), Option.match({onNone: () => ask, onSome: Fiber.join}))
		),
		drop: Effect.sync(() => MutableRef.set(early, Option.none()))
	}
})

// The session in the Keychain. The names it was saved under stay, or everybody is signed out.
export function keychainSession(key = 'auth.session', identity: {readonly keychainService?: string} = {}) {
	const options = {...identity, keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY}
	return {
		readSession: () => getItemAsync(key, options),
		writeSession: secret =>
			Predicate.isUndefined(secret) ? deleteItemAsync(key, options) : setItemAsync(key, secret, options)
	} satisfies IPhoneSessionStore
}

// An app wakes when it comes back from the background, not from Control Centre, and when its network changes in front.
const phoneWakes = Effect.fnUntraced(function* (wake: () => void) {
	// iOS may have started it there, to take a share's answer.
	const left = MutableRef.make((yield* AppState.get) === 'background')
	yield* noteLeaving(left)
	// A stream would tell of the return only after the event, when others may have asked on the dead connection.
	const visibility = yield* Query.Visibility
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			visibility.subscribe(active => {
				if (active && MutableRef.getAndSet(left, false)) wake()
			})
		),
		stop => Effect.sync(stop)
	)
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			device.addListener('reconnected', () => {
				if (!MutableRef.get(left)) wake()
			})
		),
		reconnected => Effect.sync(() => reconnected.remove())
	)
})

declare type NotificationEvents = {
	addListener: (event: 'open', listener: (event: {path: string}) => void) => {remove: () => void}
	takeOpened: () => PromiseLike<string | null>
}

// Everything an iPhone app takes from its name: its origins and scheme, the Keychain session and router.
export function layerIPhoneShell<Routes extends Router.Routes>(options: {
	readonly files?: {readonly clear: Effect.Effect<void, SnapshotError>; readonly folder: string}
	readonly linkScheme?: string
	// Registers the tokens that start the app's Live Activities, in place of the one that takes alerts.
	readonly liveActivities?: ActivityTokens
	readonly name: string
	readonly notifications?: true
	// The routes a relaunch opens again when they were on show as the app was left.
	readonly reopens?: (route: Routes['Type']) => boolean
	readonly replace?: (route: Routes['Type']) => boolean
	readonly route: Routes
	readonly store?: IPhoneSessionStore
}) {
	const origins = iphoneOrigins(options.name)
	// Keep unsent changes in an independent atomic file, never in the bounded view.
	function file(entry: SnapshotEntry) {
		return entry === 'copy' || entry === 'place'
			? ([options.name, entry] as const)
			: ([`${options.name}-${entry}`, 'copy'] as const)
	}
	function write(entry: SnapshotEntry, text: Option.Option<string>) {
		return kept(() => device.writeSnapshot(...file(entry), Option.getOrUndefined(text)))
	}
	const prepare = Option.match(Option.fromUndefinedOr(options.files), {
		onNone: () => Effect.void,
		onSome: files =>
			Effect.ignore(
				kept(() => device.prepareOfflineFiles(files.folder)),
				{log: 'Warn', message: 'Could not prepare offline files'}
			)
	})
	const storage = {
		read: entry =>
			Effect.map(
				kept(() => device.readSnapshot(...file(entry))),
				Option.fromNullishOr
			),
		remove: entry => write(entry, Option.none()),
		write: (entry, text) => write(entry, Option.some(text))
	} satisfies SnapshotStorage
	const updates = Layer.unwrap(
		Effect.map(Router.Router, router =>
			layerUpdates(
				kept(() => device.mayRestart()),
				{drop: storage.remove('place'), keep: Effect.suspend(() => storage.write('place', router.location().url))}
			)
		)
	)
	const leaving = Layer.effectDiscard(
		Effect.gen(function* () {
			const reopens = options.reopens
			if (Predicate.isUndefined(reopens)) return
			const router = yield* Router.Router
			const account = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const left = Effect.suspend(() => {
				if (!registry.get(account.canReopen)) return Effect.void
				const url = router.location().url
				return Option.exists(options.route.parse(url), reopens)
					? account.commit(registry.get(account.credentials), storage.write('place', `${LEFT}${url}`))
					: storage.remove('place')
			})
			// A newer version may start while the app is away, and has just read the place it was left at.
			yield* Stream.fromEffect(AppState.get).pipe(
				Stream.filter(state => state === 'background'),
				Stream.concat(turned('background')),
				Stream.map(() => left),
				Stream.merge(Stream.map(turned('active'), () => storage.remove('place'))),
				Stream.runForEach(Effect.ignore({log: 'Warn', message: 'Where the app was left could not be kept'})),
				Effect.forkScoped
			)
		})
	)
	return Layer.unwrap(
		Effect.gen(function* () {
			const session = iphoneSession(origins, options.store ?? keychainSession(), openAuthSessionAsync, WebSocket)
			// Where a restart into a newer version, or the person, left off, read once and ahead of the copy, which can be large.
			const place = yield* storage.read('wipe').pipe(
				Effect.flatMap(mark => (Option.isSome(mark) ? Effect.succeedNone : storage.read('place'))),
				Effect.tap(Option.match({onNone: () => Effect.void, onSome: () => storage.remove('place')})),
				Effect.option,
				Effect.map(Option.flatten),
				Effect.map(
					Option.map(text => ({path: String.replace(text, LEFT, ''), restarted: !String.startsWith(text, LEFT)}))
				),
				Effect.forkScoped
			)
			const copy = yield* askEarly(storage.read('copy'))

			const telemetry = yield* Layer.build(layerIPhoneTelemetry(options.name, origins.appOrigin))
			// The connection and the reads open in the atoms' own runtime, where without these no return would be heard.
			const foreground = Layer.provideMerge(
				AppState.layerVisibility,
				Layer.succeed(Native.Device, yield* Native.Device)
			)
			yield* Effect.sync(() => Atom.runtime.addGlobalLayer(foreground))
			// The Home Screen widget empties once the key comes or goes.
			const reload = Effect.ignore(
				kept(() => device.reloadWidgets()),
				{log: 'Warn', message: 'The Home Screen widget still shows what it last knew'}
			)
			const shell = layerShell(layerSocketProtocol(session.layerIPhoneSocket, phoneWakes), {
				acceptSignIn: Effect.map(session.acceptSignIn, Option.map(Effect.andThen(reload))),
				endSession: Effect.ensuring(session.signOut(fetch), reload),
				leavesForSignIn: false,
				read: session.readIPhoneAccount(fetch),
				recordFirstValue: Context.get(telemetry, FirstValueSink),
				snapshot: {
					app: options.name,
					clearFiles: [
						kept(() => device.clearKeptPictures()),
						...Option.match(Option.fromUndefinedOr(options.files), {onNone: () => [], onSome: files => [files.clear]})
					],

					origin: `${origins.appOrigin}\n${origins.gatewayOrigin}`,
					storage: {
						read: entry => (entry === 'copy' ? copy.answer : storage.read(entry)),
						remove: entry => Effect.andThen(copy.drop, storage.remove(entry)),
						write: (entry, text) => Effect.andThen(copy.drop, storage.write(entry, text))
					}
				}
			})

			// Under all of it, so what each part waits for is told too.
			return Layer.provideMerge(
				Layer.mergeAll(
					Layer.effectDiscard(prepare),
					Layer.effectDiscard(
						Effect.gen(function* () {
							const account = yield* Shell
							yield* phoneWakes(account.retry)
							const activities = Option.fromUndefinedOr(options.liveActivities)
							if (options.notifications === true || Option.isSome(activities)) {
								yield* Atom.toStream(
									Atom.readable(get =>
										!get(account.blocked) && !get(account.outside) && AsyncResult.isSuccess(get(account.account))
											? Option.some(get(account.credentials))
											: Option.none()
									)
								).pipe(
									Stream.changes,
									Stream.switchMap(value =>
										Option.isSome(value)
											? registerNotifications(origins.appOrigin, session.sessionHeaders, activities)
											: Stream.empty
									),
									Stream.runDrain,
									Effect.forkScoped
								)
							}
						})
					),
					Layer.provideMerge(
						Layer.merge(updates, leaving),
						iphoneRouter(options.route, origins.appOrigin, options.linkScheme ?? origins.scheme, {
							place: Fiber.join(place),
							// A tapped notification opens the screen it names.
							...(options.notifications === true
								? {
										subscribe: go =>
											requireNativeModule<NotificationEvents>('DeslopNotificationDevice').addListener('open', event =>
												go(event.path)
											),
										tapped: Effect.map(
											Effect.promise(() =>
												requireNativeModule<NotificationEvents>('DeslopNotificationDevice').takeOpened()
											),
											Option.fromNullishOr
										)
									}
								: {}),
							...Option.match(Option.fromUndefinedOr(options.replace), {
								onNone: () => ({}),
								onSome: replace => ({
									replace: (location: Router.Location) => Option.exists(options.route.parse(location.url), replace)
								})
							})
						})
					)
				),
				Layer.mergeAll(Layer.succeedContext(telemetry), foreground, Layer.provideMerge(shell, FetchHttpClient.layer))
			)
		})
	)
}

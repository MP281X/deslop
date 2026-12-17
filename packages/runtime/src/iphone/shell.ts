import {Effect, Layer, Option, Schema, Stream, String} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {Router} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {openAuthSessionAsync} from 'expo-web-browser'
import {fetch} from 'expo/fetch'
import {AppState, Dimensions, Linking} from 'react-native'
import NativeSourceCode from 'react-native/Libraries/NativeModules/specs/NativeSourceCode'
import WebSocket from 'react-native/Libraries/WebSocket/WebSocket'

import {Profile, profileAtom, profileRegistry} from '@deslop/components/native/navigation'
import {iphoneRouter} from '@deslop/components/native/router'
import type {IPhoneLink} from '@deslop/components/native/router'
import {avatarOf} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {observe} from '#client/atom.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {OpenUrl, Shell, layerShell} from '#client/shell.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {activation, registerNotifications} from '#iphone/notifications.ts'
import {iphoneSession, secureSession} from '#iphone/session.ts'
import type {IPhoneSessionStore} from '#iphone/session.ts'
import {layerIPhoneTelemetry} from '#iphone/telemetry.ts'

class OpenUrlError extends Schema.TaggedError<OpenUrlError, {readonly brand: unique symbol}>()('OpenUrlError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}

declare type DeviceModule = {
	addListener: (event: 'reconnected', listener: () => void) => {remove: () => void}
	prepareOfflineFiles: (folder: string) => PromiseLike<void>
	readSnapshot: (app: string, entry: SnapshotEntry) => PromiseLike<string | null>
	writeSnapshot: (app: string, entry: SnapshotEntry, text?: string) => PromiseLike<void>
}

const device = requireNativeModule<DeviceModule>('DeslopComponents')

declare type NotificationEvents = {addListener: (event: 'openPeople', listener: () => void) => {remove: () => void}}

// Everything an iPhone app takes from its name: its origins and scheme, the Keychain session and router.
export function layerIPhoneShell<Routes extends Router.Routes>(options: {
	readonly files?: {readonly clear: Effect.Effect<void, SnapshotError>; readonly folder: string}
	readonly link?: (url: string) => Option.Option<IPhoneLink>
	readonly linkScheme?: string
	readonly name: string
	readonly notifications?: true
	readonly replace?: (route: Routes['Type']) => boolean
	readonly route: Routes
	readonly store?: IPhoneSessionStore
}) {
	const origins = iphoneOrigins(options.name)
	function write(entry: SnapshotEntry, text: Option.Option<string>) {
		return Effect.tryPromise({
			catch: cause => SnapshotError.make({cause}),
			try: () => device.writeSnapshot(options.name, entry, Option.getOrUndefined(text))
		})
	}
	const prepare = Option.match(Option.fromUndefinedOr(options.files), {
		onNone: () => Effect.void,
		onSome: files =>
			Effect.ignore(
				Effect.tryPromise({
					catch: cause => SnapshotError.make({cause}),
					try: () => device.prepareOfflineFiles(files.folder)
				}),
				{log: 'Warn', message: 'Could not prepare offline files'}
			)
	})
	const storage = {
		read: entry =>
			Effect.map(
				Effect.tryPromise({
					catch: cause => SnapshotError.make({cause}),
					try: () => device.readSnapshot(options.name, entry)
				}),
				Option.fromNullishOr
			),
		remove: entry => write(entry, Option.none()),
		write: (entry, text) => write(entry, Option.some(text))
	} satisfies SnapshotStorage
	return Layer.unwrap(
		Effect.map(
			iphoneSession(
				origins,
				options.store ??
					secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY),
				openAuthSessionAsync,
				WebSocket
			),
			session => {
				const shell = layerShell(
					layerSocketProtocol(session.layerIPhoneSocket),
					{
						acceptSignIn: session.acceptSignIn,
						endSession: session.signOut(fetch),
						hasSession: Option.some(session.hasSession),
						leavesForSignIn: false,
						read: session.readIPhoneAccount(fetch),
						recordFirstValue: Option.none(),
						snapshot: Option.some({
							app: options.name,
							clearFiles: options.files?.clear ?? Effect.void,
							hasSession: Option.some(session.hasSession),
							origin: `${origins.appOrigin}\n${origins.gatewayOrigin}`,
							storage
						})
					},
					'manual'
				)

				return Layer.mergeAll(
					Layer.effectDiscard(prepare),
					Layer.effectDiscard(
						Effect.gen(function* () {
							const account = yield* Shell
							yield* activation.pipe(
								Stream.drop(1),
								Stream.runForEach(() => Effect.sync(account.recheck)),
								Effect.forkScoped
							)
							yield* Effect.acquireRelease(
								Effect.sync(() => device.addListener('reconnected', account.retry)),
								subscription => Effect.sync(subscription.remove.bind(subscription))
							)
							if (options.notifications === true) {
								yield* Atom.toStream(
									Atom.readable(get =>
										!get(account.blocked) && AsyncResult.isSuccess(get(account.account))
											? Option.some(get(account.credentials))
											: Option.none()
									)
								).pipe(
									Stream.changes,
									Stream.switchMap(value =>
										Option.isSome(value)
											? Stream.fromEffect(registerNotifications(origins.appOrigin, {headers: session.sessionHeaders}))
											: Stream.empty
									),
									Stream.runDrain,
									Effect.forkScoped
								)
							}
							// The sidebar's profile shows whoever the shell has admitted.
							yield* observe(account.account, result => {
								if (!AsyncResult.isSuccess(result)) return profileRegistry.set(profileAtom, Option.none())
								return profileRegistry.set(
									profileAtom,
									Option.some(Profile.make({avatar: avatarOf(result.value.id), name: result.value.name}))
								)
							}).pipe(Stream.runDrain, Effect.forkScoped)
						})
					).pipe(Layer.provideMerge(shell), Layer.provide(FetchHttpClient.layer)),
					OpenUrl.toLayer(request =>
						Effect.ignore(
							Effect.tryPromise({
								catch: cause => OpenUrlError.make({cause: Option.some(cause), message: 'Could not open the URL'}),
								try: () => Linking.openURL(request.url)
							}),
							{log: 'Warn', message: 'Could not open the URL'}
						)
					),
					layerIPhoneTelemetry({
						app: options.name,
						appOrigin: origins.appOrigin,
						device: {
							active: () => AppState.currentState === 'active',
							// One frame starts after the commit reaches the main thread, the next shows it.
							frame: callback => {
								requestAnimationFrame(() => {
									requestAnimationFrame(callback)
								})
							},
							onBackground: callback => {
								const subscription = AppState.addEventListener('change', state => {
									if (state !== 'active') callback()
								})
								return () => subscription.remove()
							},
							// The Simulator runs the app from a folder of its own.
							simulator: String.includes(NativeSourceCode.getConstants().scriptURL ?? '', 'CoreSimulator'),
							window: () => Dimensions.get('window')
						}
					}).pipe(
						Layer.provide(FetchHttpClient.layer),
						Layer.provideMerge(
							iphoneRouter(options.route, origins.appOrigin, options.linkScheme ?? origins.scheme, {
								...(options.name === 'gateway'
									? {
											subscribe: go =>
												requireNativeModule<NotificationEvents>('DeslopNotificationDevice').addListener(
													'openPeople',
													() => go('/?section=people')
												)
										}
									: {}),
								...Option.match(Option.fromUndefinedOr(options.link), {onNone: () => ({}), onSome: link => ({link})}),
								...Option.match(Option.fromUndefinedOr(options.replace), {
									onNone: () => ({}),
									onSome: replace => ({
										replace: (location: Router.Location) => Option.exists(options.route.parse(location.url), replace)
									})
								})
							})
						)
					)
				)
			}
		)
	)
}

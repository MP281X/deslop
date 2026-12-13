// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Effect, Layer, Option, Schema, Stream, String} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {Router} from 'effect/ui'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {openAuthSessionAsync} from 'expo-web-browser'
import {fetch} from 'expo/fetch'
import {AppState, Dimensions, Linking, Settings} from 'react-native'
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
import {registerNotifications} from '#iphone/notifications.ts'
import {iphoneSession, secureSession} from '#iphone/session.ts'
import type {IPhoneSessionStore} from '#iphone/session.ts'
import {layerIPhoneTelemetry} from '#iphone/telemetry.ts'

class OpenUrlError extends Schema.TaggedError<OpenUrlError, {readonly brand: unique symbol}>()('OpenUrlError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}

function snapshotKey(entry: SnapshotEntry) {
	return `deslop.snapshot.${entry}`
}

function writeSnapshotSetting(entry: SnapshotEntry, text: string) {
	return Effect.try({
		catch: cause => SnapshotError.make({cause}),
		try: () => Settings.set({[snapshotKey(entry)]: text})
	})
}

// The preference domain is already private to each installed app.
const SNAPSHOT_SETTINGS = {
	read: entry => Effect.sync(() => Schema.decodeUnknownOption(Schema.NonEmptyString)(Settings.get(snapshotKey(entry)))),
	// Empty values carry neither a copy nor an epoch; write them across the native bridge.
	remove: entry => writeSnapshotSetting(entry, ''),
	write: writeSnapshotSetting
} satisfies SnapshotStorage

// Everything an iPhone app takes from its name: its origins and scheme, the Keychain session and router.
export function layerIPhoneShell<Routes extends Router.Routes>(options: {
	readonly keepView?: true
	readonly link?: (url: string) => Option.Option<IPhoneLink>
	readonly linkScheme?: string
	readonly name: string
	readonly notifications?: true
	readonly replace?: (route: Routes['Type']) => boolean
	readonly route: Routes
	readonly snapshots?: SnapshotStorage
	readonly store?: IPhoneSessionStore
}) {
	const origins = iphoneOrigins(options.name)
	const snapshots = options.keepView === true ? SNAPSHOT_SETTINGS : options.snapshots
	const session = iphoneSession(
		origins,
		options.store ?? secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY),
		openAuthSessionAsync,
		WebSocket
	)
	const shell = layerShell(
		layerSocketProtocol(session.layerIPhoneSocket),
		{
			acceptSignIn: session.acceptSignIn,
			endSession: session.signOut(fetch),
			hasSession: Option.some(session.hasSession),
			leavesForSignIn: false,
			read: session.readIPhoneAccount(fetch),
			recordFirstValue: Option.none(),
			snapshot: Option.map(Option.fromUndefinedOr(snapshots), storage => ({
				app: options.name,
				hasSession: session.hasSession.pipe(
					Effect.option,
					Effect.map(present => Option.contains(present, true)),
					Option.some
				),
				origin: `${origins.appOrigin}\n${origins.authOrigin}`,
				storage
			}))
		},
		'manual'
	)

	return Layer.mergeAll(
		Layer.effectDiscard(
			Effect.gen(function* () {
				const account = yield* Shell
				yield* Effect.acquireRelease(
					Effect.sync(() =>
						AppState.addEventListener('change', state => {
							if (state === 'active') account.recheck()
						})
					),
					subscription => Effect.sync(() => subscription.remove())
				)
				if (options.notifications === true) {
					yield* Atom.toStream(
						Atom.readable(get =>
							Option.liftPredicate(
								get(account.credentials),
								() => !get(account.blocked) && AsyncResult.isSuccess(get(account.account))
							)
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

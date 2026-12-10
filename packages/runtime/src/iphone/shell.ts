// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Effect, Layer, Option, Schema, Stream, String} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import type {Router} from 'effect/ui'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {openAuthSessionAsync} from 'expo-web-browser'
import {fetch} from 'expo/fetch'
import {Settings} from 'react-native'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import NativeSourceCode from 'react-native/Libraries/NativeModules/specs/NativeSourceCode'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'
import WebSocket from 'react-native/Libraries/WebSocket/WebSocket'

import {profileAtom, profileRegistry} from '@deslop/components/native/navigation'
import {iphoneRouter} from '@deslop/components/native/router'
import type {IPhoneLink} from '@deslop/components/native/router'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {observe} from '#client/atom.ts'
import {layerSocketProtocol} from '#client/protocol.ts'
import {NativeFirstRead, OpenUrl, Shell, layerShell} from '#client/shell.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {iphoneSession, secureSession} from '#iphone/session.ts'
import type {IPhoneSessionStore} from '#iphone/session.ts'
import {layerIPhoneTelemetry} from '#iphone/telemetry.ts'
import {layerUpdates} from '#iphone/updates.ts'
import {Account} from '#shared/schema.ts'

class OpenUrlError extends Schema.TaggedError<OpenUrlError>()('OpenUrlError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}

// The account an iPhone keeps for a start without a network, with whatever else the app keeps for it: `clear` drops it all when Auth refuses the account, `wipe` when the person signs out, and says whether everything went, and `failure` is what the app says when it did not.
export type IPhoneOffline = {
	readonly clear: Effect.Effect<void>
	readonly failure: string
	readonly read: Effect.Effect<Option.Option<string>>
	readonly wipe: Effect.Effect<boolean>
	readonly write: (text: string) => Effect.Effect<void>
}

type AccountText = typeof AccountText.Type
const AccountText = Schema.fromJsonString(Account)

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
	readonly offline?: IPhoneOffline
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
	const offline = Option.map(Option.fromUndefinedOr(options.offline), kept => ({
		clear: kept.clear,
		read: kept.read.pipe(
			Effect.map(Option.flatMap(Schema.decodeOption(AccountText))),
			Effect.flatMap(found =>
				Option.match(found, {
					onNone: () => Effect.succeedNone,
					onSome: account => {
						if (!account.signOut) return Effect.succeed(found)
						return Effect.map(Effect.option(session.hasSession), checked => {
							if (Option.contains(checked, true)) return found
							return Option.none()
						})
					}
				})
			)
		),
		save: Effect.fnUntraced(function* (account: Account) {
			yield* Schema.encodeEffect(AccountText)(account).pipe(
				Effect.flatMap(kept.write),
				Effect.ignore({log: 'Warn', message: 'The offline account could not be saved'})
			)
		}),
		wipe: Effect.map(kept.wipe, wiped => Option.liftPredicate(kept.failure, () => !wiped))
	}))
	const shell = layerShell(
		layerSocketProtocol(session.layerIPhoneSocket),
		{
			acceptSignIn: session.acceptSignIn,
			endSession: session.signOut(fetch),
			hasSession: Option.some(session.hasSession),
			leavesForSignIn: false,
			offline,
			read: session.readIPhoneAccount(fetch),
			recordFirstValue: Option.none(),
			snapshot: Option.map(Option.fromUndefinedOr(snapshots), storage => ({
				app: options.name,
				hasSession: Option.some(
					Effect.map(Effect.option(session.hasSession), present => Option.contains(present, true))
				),
				origin: `${origins.appOrigin}\n${origins.authOrigin}`,
				storage
			}))
		},
		'manual'
	)

	return Layer.mergeAll(
		NativeFirstRead.layer,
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
				// The sidebar's profile shows whoever the shell has admitted.
				yield* observe(account.account, result => {
					if (!AsyncResult.isSuccess(result)) return profileRegistry.set(profileAtom, Option.none())
					return profileRegistry.set(profileAtom, Option.some({id: result.value.id, name: result.value.name}))
				}).pipe(Stream.runDrain, Effect.forkScoped)
			})
		).pipe(Layer.provideMerge(shell), Layer.provide(FetchHttpClient.layer)),
		layerUpdates,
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

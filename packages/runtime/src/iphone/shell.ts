import 'react-native/Libraries/Core/setUpXHR'

import type {Router} from '@effect/ui'

import {Effect, Layer, Option, Schema, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, deleteItemAsync, getItemAsync, setItemAsync} from 'expo-secure-store'
import {openAuthSessionAsync} from 'expo-web-browser'
import {fetch} from 'expo/fetch'
import AppState from 'react-native/Libraries/AppState/AppState'
import Linking from 'react-native/Libraries/Linking/Linking'
import WebSocket from 'react-native/Libraries/WebSocket/WebSocket'

import {iphoneRouter} from '@deslop/components/native/router'
import type {IPhoneLink} from '@deslop/components/native/router'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {layerSocketProtocol} from '#client/protocol.ts'
import {OpenUrl, Shell, SignOut, SignOutSession, layerShell} from '#client/shell.ts'
import {iphoneSession, secureSession} from '#iphone/session.ts'
import type {IPhoneSessionStore} from '#iphone/session.ts'
import {layerUpdates} from '#iphone/updates.ts'
import {Account} from '#shared/schema.ts'

class OpenUrlError extends Schema.TaggedError<OpenUrlError>()('OpenUrlError', {
	cause: Schema.optional(Schema.Defect()),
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

// Everything an iPhone app takes from its name: its origins and scheme, the Keychain session and router.
export function layerIPhoneShell<Routes extends Router.Routes>(options: {
	readonly confirmsSignOut?: (status: number) => boolean
	readonly link?: (url: string) => Option.Option<IPhoneLink>
	readonly linkScheme?: string
	readonly name: string
	readonly offline?: IPhoneOffline
	readonly replace?: (route: Routes['Type']) => boolean
	readonly route: Routes
	readonly store?: IPhoneSessionStore
}) {
	const origins = iphoneOrigins(options.name)
	const session = iphoneSession(
		origins,
		options.store ?? secureSession({deleteItemAsync, getItemAsync, setItemAsync}, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY),
		openAuthSessionAsync,
		WebSocket
	)
	const offline = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(options.offline), kept => ({
			clear: kept.clear,
			read: pipe(
				kept.read,
				Effect.map(Option.flatMap(Schema.decodeOption(AccountText))),
				Effect.flatMap(found =>
					Option.match(found, {
						onNone: () => Effect.succeedNone,
						onSome: account => {
							if (!account.signOut) return Effect.succeed(found)
							return Effect.map(Effect.option(session.hasSession), checked =>
								Option.filter(found, () => Option.contains(checked, true))
							)
						}
					})
				)
			),
			save: Effect.fnUntraced(function* (account: Account) {
				yield* pipe(
					Schema.encodeEffect(AccountText)(account),
					Effect.flatMap(kept.write),
					Effect.ignore({log: 'Warn', message: 'The offline account could not be saved'})
				)
			}),
			wipe: Effect.map(kept.wipe, wiped => Option.liftPredicate(kept.failure, () => !wiped))
		}))
	)
	const shell = layerShell(
		layerSocketProtocol(session.layerIPhoneSocket),
		{
			acceptSignIn: session.acceptSignIn,
			endSession: session.signOut(fetch, options.confirmsSignOut),
			hasSession: session.hasSession,
			...Option.match(Option.fromUndefinedOr(offline), {onNone: () => ({}), onSome: kept => ({offline: kept})}),
			read: session.readIPhoneAccount(fetch)
		},
		false
	)
	const foreground = Layer.effectDiscard(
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
		})
	)
	return Layer.mergeAll(
		pipe(foreground, Layer.provideMerge(shell), Layer.provide(FetchHttpClient.layer)),
		layerUpdates,
		OpenUrl.toLayer(request =>
			Effect.ignore(
				Effect.tryPromise({
					catch: cause => OpenUrlError.make({cause, message: 'Could not open the URL'}),
					try: () => Linking.openURL(request.url)
				}),
				{log: 'Warn', message: 'Could not open the URL'}
			)
		),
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
}

// An app's sign out: Auth's answer through the shell's session, whether or not Auth confirmed it.
export const layerSignOut = SignOut.toLayer(
	Effect.map(SignOutSession, signOut => () => signOut({failure: 'Could not clear the session'}))
)

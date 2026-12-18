import {Effect, Function, Option, Queue, Redacted, Schema, Stream, String} from 'effect'

import {FetchHttpClient, Headers, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {requireNativeModule} from 'expo'
import {fetch} from 'expo/fetch'
import {AppState} from 'react-native'

import {observePushTokens} from '#client/push.ts'
import {ApnsError} from '#shared/apns.ts'
import {outageUnlessRefused} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {NOTIFICATION_ACTIONS_PATH, NOTIFICATIONS_PATH, NotificationToken} from '#shared/notifications.ts'

declare type DeviceModule = {
	addListener: (event: 'token', listener: (event: {value: string}) => void) => {remove: () => void}
	register: (quiet: boolean, actions: string) => PromiseLike<void>
}

export const activation = Stream.callback<void>(queue =>
	Effect.acquireRelease(
		Effect.sync(() => {
			Queue.offerUnsafe(queue, undefined)
			return AppState.addEventListener('change', state => {
				if (state === 'active') Queue.offerUnsafe(queue, undefined)
			})
		}),
		listener => Effect.sync(() => listener.remove())
	)
)

// A fresh account or foreground activation reads the current Keychain headers again. Portfolio has only tailnet access.
export function registerNotifications<E>(
	origin: string,
	options: {readonly headers?: Effect.Effect<Headers.Headers, E>; readonly quiet?: true}
) {
	if (!String.startsWith(origin, 'https://')) return Effect.void
	const url = `${origin}${NOTIFICATIONS_PATH}`
	const tokens = Stream.callback<{value: string}>(
		Effect.fnUntraced(function* (queue) {
			const device = requireNativeModule<DeviceModule>('DeslopNotificationDevice')
			yield* Effect.acquireRelease(
				Effect.sync(() =>
					device.addListener('token', event => {
						Queue.offerUnsafe(queue, event)
					})
				),
				listener => Effect.sync(() => listener.remove())
			)
			yield* Effect.ignore(
				Effect.tryPromise({
					catch: cause =>
						ApnsError.make({cause: Option.some(cause), message: 'Notification permission could not be requested'}),
					try: () => device.register(options.quiet === true, `${origin}${NOTIFICATION_ACTIONS_PATH}`)
				}),
				{log: 'Warn', message: 'Notification permission could not be requested'}
			)
		})
	)
	const connect = Effect.gen(function* () {
		// Defer registration until the first frame and cancel it if the account changes first.
		yield* Effect.callback<void>(resume => {
			const frame = requestAnimationFrame(() => resume(Effect.void))
			return Effect.sync(() => cancelAnimationFrame(frame))
		})
		const headers = yield* options.headers ?? Effect.succeed(Headers.empty)
		if (!(yield* fetchDecoded(HttpClientRequest.get(url, {headers}), okJson(Schema.Boolean), '10 seconds'))) {
			return Stream.empty
		}
		return observePushTokens(tokens, Stream.empty, token =>
			NotificationToken.makeEffect({token: Redacted.make(token)}).pipe(
				Effect.flatMap(body =>
					HttpClientRequest.schemaBodyJson(NotificationToken)(HttpClientRequest.post(url, {headers}), body)
				),
				Effect.flatMap(request => fetchDecoded(request, HttpClientResponse.filterStatusOk, '10 seconds')),
				Effect.asVoid,
				outageUnlessRefused('Notification registration could not be completed')
			)
		)
	})
	return activation.pipe(
		Stream.switchMap(() =>
			Stream.unwrap(Effect.match(connect, {onFailure: () => Stream.empty, onSuccess: Function.identity}))
		),
		Stream.runDrain,
		Effect.provideService(FetchHttpClient.Fetch, fetch),
		Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
	)
}

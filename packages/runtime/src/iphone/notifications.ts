import {AppState} from '@effect/ui-native/kit'

import {Effect, Function, MutableRef, Option, Queue, Redacted, Schema, Stream, String} from 'effect'

import {FetchHttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {Headers} from 'effect/http'
import {requireNativeModule} from 'expo'
import {fetch} from 'expo/fetch'

import {registerTokens, untilAnswered} from '#client/push.ts'
import {ApnsError} from '#shared/apns.ts'
import type {ApnsToken} from '#shared/apns.ts'
import {asAuthError} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {NOTIFICATIONS_PATH, NotificationToken} from '#shared/notifications.ts'

declare type DeviceModule = {
	addListener: (event: 'token', listener: (event: {value: string}) => void) => {remove: () => void}
	register: () => PromiseLike<void>
}

export function turned(to: AppState.State) {
	return AppState.changes.pipe(
		Stream.filter(state => state === to),
		Stream.as(undefined)
	)
}

// Sets `left` each time the app goes to the background.
export function noteLeaving(left: MutableRef.MutableRef<boolean>) {
	return turned('background').pipe(
		Stream.runForEach(() => Effect.sync(() => MutableRef.set(left, true))),
		Effect.forkScoped
	)
}

export const activation = Stream.concat(Stream.succeed(undefined), turned('active'))

// The tokens an app registers alongside alert ones: those that start the Live Activities of `bundle`.
export type ActivityTokens = {readonly bundle: string; readonly tokens: Stream.Stream<{readonly value: unknown}>}

const alertTokens = Effect.fnUntraced(function* () {
	const queue = yield* Queue.unbounded<{value: string}>()
	const device = requireNativeModule<DeviceModule>('DeslopNotificationDevice')
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			device.addListener('token', event => {
				Queue.offerUnsafe(queue, event)
			})
		),
		listener => Effect.sync(listener.remove.bind(listener))
	)
	yield* Effect.ignore(
		Effect.tryPromise({
			catch: cause =>
				ApnsError.make({cause: Option.some(cause), message: 'Notification permission could not be requested'}),
			try: () => device.register()
		}),
		{log: 'Warn', message: 'Notification permission could not be requested'}
	)
	return Stream.fromQueue(queue)
}, Stream.unwrap)

// Registration waits for the first frame.
const firstFrame = Effect.callback<void>(resume => {
	const frame = requestAnimationFrame(() => resume(Effect.void))
	return Effect.sync(() => cancelAnimationFrame(frame))
})

// A fresh account or foreground activation reads the current Keychain headers again, and a changed account cancels it.
export function registerNotifications<E>(
	origin: string,
	sessionHeaders: Effect.Effect<Headers.Headers, E>,
	activities: Option.Option<ActivityTokens>
) {
	if (!String.startsWith(origin, 'https://')) return Stream.empty
	const url = `${origin}${NOTIFICATIONS_PATH}`
	const register = Effect.fnUntraced(function* (
		headers: Headers.Headers,
		token: ApnsToken,
		starts: Option.Option<string>
	) {
		const body = yield* NotificationToken.makeEffect({starts, token: Redacted.make(token)})
		const request = HttpClientRequest.post(url, {headers})
		yield* fetchDecoded(
			yield* HttpClientRequest.schemaBodyJson(NotificationToken)(request, body),
			HttpClientResponse.filterStatusOk,
			'10 seconds'
		)
	}, asAuthError('Notification registration could not be completed'))
	const connect = Effect.gen(function* () {
		yield* firstFrame
		const headers = yield* sessionHeaders
		const asked = fetchDecoded(HttpClientRequest.get(url, {headers}), okJson(Schema.Boolean), '10 seconds')
		if (!(yield* untilAnswered(asAuthError('Notifications could not be asked about')(asked)))) return Stream.empty
		const alerts = registerTokens(alertTokens(), token => register(headers, token, Option.none()))
		if (Option.isNone(activities)) return alerts
		const app = activities.value
		return Stream.merge(
			alerts,
			registerTokens(app.tokens, token => register(headers, token, Option.some(app.bundle)))
		)
	})
	return activation.pipe(
		Stream.switchMap(() =>
			Stream.unwrap(Effect.match(connect, {onFailure: () => Stream.empty, onSuccess: Function.identity}))
		),
		Stream.provideService(FetchHttpClient.Fetch, fetch),
		Stream.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
	)
}

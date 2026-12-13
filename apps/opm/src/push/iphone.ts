import {Effect, Option, Queue, Schema, Stream} from 'effect'

import {requireNativeModule} from 'expo'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	requestPermissionsAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'

import {ChapterBundle, PushError} from './contract.ts'

import {ChapterIdentity} from '#chapters/contract.ts'

type Token = typeof Token.Type
const Token = Schema.Struct({data: Schema.String, type: Schema.Literal('ios')})

function listen(register: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(register), subscription => Effect.sync(() => subscription.remove()))
}

function nativeCall<A>(request: () => PromiseLike<A>, message: string) {
	return Effect.tryPromise({catch: cause => PushError.make({cause: Option.some(cause), message}), try: request}).pipe(
		Effect.tapError(error => Effect.logWarning(error.message)),
		Effect.option
	)
}

export const notifications = {
	taps: Stream.callback<ChapterIdentity>(
		Effect.fnUntraced(function* (queue) {
			function tap(response: NotificationResponse) {
				const chapter = Option.getOrUndefined(
					Schema.decodeUnknownOption(ChapterIdentity)(response.notification.request.content.data)
				)
				if (chapter === undefined) return
				clearLastNotificationResponse()
				Queue.offerUnsafe(queue, chapter)
			}
			yield* listen(() => addNotificationResponseReceivedListener(tap))
			const last = getLastNotificationResponse()
			if (last !== null) tap(last)
		})
	),
	tokens: Stream.callback<{bundle: ChapterBundle; value: string}>(
		Effect.fnUntraced(function* (queue) {
			const identity = Schema.decodeUnknownOption(ChapterBundle)(
				requireNativeModule<{bundle: string}>('OpmReader').bundle
			)
			if (Option.isNone(identity)) return
			const bundle = identity.value
			if (
				!Option.exists(
					yield* nativeCall(() => requestPermissionsAsync(), 'Notification permission could not be read.'),
					value => value.granted
				)
			) {
				return
			}
			function record(reply: unknown) {
				const token = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(reply))
				if (token !== undefined) Queue.offerUnsafe(queue, {bundle, value: token.data})
			}
			yield* listen(() => addPushTokenListener(record))
			const initial = yield* nativeCall(() => getDevicePushTokenAsync(), 'The notification token could not be read.')
			if (Option.isSome(initial)) record(initial.value)
		})
	)
}

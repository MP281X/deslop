import {Effect, Layer, Option, Predicate, Queue, Schema, Stream, Struct, SubscriptionRef} from 'effect'

import {Router} from 'effect/ui'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	getPermissionsAsync,
	requestPermissionsAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'
import {AppState} from 'react-native'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {DeployApp} from '#app'
import {DeployRoute, isDetail, layerDeploy} from '#reads'

import {ItemId} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {NotificationPhone} from '#push/screen.ts'
import {Workspace} from '#workspace/iphone.ts'

// The APNs token Expo reports for this phone.
class Token extends Schema.Class<Token, {readonly brand: unique symbol}>('deploy/Token')({
	data: Schema.String,
	type: Schema.Literal('ios')
}) {}

// What a service alert carries: the row it opens.
class Payload extends Schema.Class<Payload, {readonly brand: unique symbol}>('deploy/Payload')({item: ItemId}) {}

function listen(register: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(register), subscription => Effect.sync(() => subscription.remove()))
}

function notificationCall<A>(request: () => PromiseLike<A>, message: string) {
	return Effect.option(
		Effect.tryPromise({catch: cause => DeployError.make({cause: Option.some(cause), message}), try: request})
	)
}

const deviceTokens = Stream.callback<{value: string}>(
	Effect.fnUntraced(function* (queue) {
		function record(reply: unknown) {
			const device = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(reply))
			if (Predicate.isNotUndefined(device)) Queue.offerUnsafe(queue, {value: device.data})
		}
		yield* listen(() => addPushTokenListener(record))
		yield* Effect.tap(
			notificationCall(() => getDevicePushTokenAsync(), 'Notification token could not be read'),
			result => Effect.sync(() => Option.map(result, record))
		)
	})
)

const notificationPhone = Layer.effect(
	NotificationPhone,
	Effect.gen(function* () {
		const permission = yield* SubscriptionRef.make(
			yield* notificationCall(() => getPermissionsAsync(), 'Notification permission could not be read')
		)
		const access = SubscriptionRef.changes(permission)
		return {
			canAsk: Stream.map(access, current => Option.exists(current, result => result.canAskAgain && !result.granted)),
			request: Effect.gen(function* () {
				if (AppState.currentState !== 'active') return
				const next = yield* notificationCall(
					() => requestPermissionsAsync(),
					'Notification permission could not be requested'
				)
				if (Option.isSome(next)) yield* SubscriptionRef.set(permission, next)
			}),
			taps: Stream.callback<ItemId>(
				Effect.fnUntraced(function* (queue) {
					function tap(response: NotificationResponse) {
						const target = Option.getOrUndefined(
							Schema.decodeUnknownOption(Payload)(response.notification.request.content.data)
						)
						if (Predicate.isUndefined(target)) return
						clearLastNotificationResponse()
						Queue.offerUnsafe(queue, target.item)
					}
					yield* listen(() => addNotificationResponseReceivedListener(tap))
					const last = getLastNotificationResponse()
					if (Predicate.isNotNull(last)) tap(last)
				})
			),
			tokens: Stream.switchMap(access, current =>
				Option.exists(current, Struct.get('granted')) ? deviceTokens : Stream.empty
			)
		}
	})
)

registerPhone(
	elements => DeployApp(elements, (h, screen) => Workspace(h, screen)),
	Router.props(DeployRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(
				layerDeploy,
				Layer.merge(
					notificationPhone,
					layerIPhoneShell({keepView: true, name: 'deploy', replace: isDetail, route: DeployRoute})
				)
			)
		)
)

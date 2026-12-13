import {Effect, Layer, Option, Queue, Schema, Stream} from 'effect'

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

type Token = typeof Token.Type
const Token = Schema.Struct({data: Schema.String, type: Schema.Literal('ios')})
type Payload = typeof Payload.Type
const Payload = Schema.Struct({item: ItemId})

function listen(register: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(register), subscription => Effect.sync(() => subscription.remove()))
}

// The system prompt follows the request even after a switch, so ask only once Deploy has stayed in front.
const settledInFront = Stream.callback<boolean>(queue =>
	Effect.andThen(
		listen(() =>
			AppState.addEventListener('change', state => {
				Queue.offerUnsafe(queue, state === 'active')
			})
		),
		Effect.sync(() => Queue.offerUnsafe(queue, AppState.currentState === 'active'))
	)
).pipe(
	Stream.changes,
	Stream.switchMap(active => (active ? Stream.fromEffect(Effect.sleep('1 second')) : Stream.empty)),
	Stream.runHead
)

function notificationCall<A>(request: () => PromiseLike<A>, message: string) {
	return Effect.option(
		Effect.tryPromise({catch: cause => DeployError.make({cause: Option.some(cause), message}), try: request})
	)
}

const notificationPhone = Layer.succeed(NotificationPhone, {
	taps: Stream.callback<ItemId>(
		Effect.fnUntraced(function* (queue) {
			function tap(response: NotificationResponse) {
				const target = Option.getOrUndefined(
					Schema.decodeUnknownOption(Payload)(response.notification.request.content.data)
				)
				if (target === undefined) return
				clearLastNotificationResponse()
				Queue.offerUnsafe(queue, target.item)
			}
			yield* listen(() => addNotificationResponseReceivedListener(tap))
			const last = getLastNotificationResponse()
			if (last !== null) tap(last)
		})
	),
	tokens: Stream.callback<{value: string}>(
		Effect.fnUntraced(function* (queue) {
			const current = Option.getOrUndefined(
				yield* notificationCall(() => getPermissionsAsync(), 'Notification permission could not be read')
			)
			if (current === undefined) return
			const permission =
				current.canAskAgain && !current.granted
					? Option.getOrUndefined(
							yield* Effect.andThen(
								settledInFront,
								notificationCall(() => requestPermissionsAsync(), 'Notification permission could not be requested')
							)
						)
					: current
			if (permission?.granted !== true) return
			function record(reply: unknown) {
				const device = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(reply))
				if (device !== undefined) Queue.offerUnsafe(queue, {value: device.data})
			}
			yield* listen(() => addPushTokenListener(record))
			yield* Effect.tap(
				notificationCall(() => getDevicePushTokenAsync(), 'Notification token could not be read'),
				result => Effect.sync(() => Option.map(result, record))
			)
		})
	)
})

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

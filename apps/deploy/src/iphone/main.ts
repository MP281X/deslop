import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option, Queue, Schema, Stream} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getDevicePushTokenAsync,
	getLastNotificationResponse,
	requestPermissionsAsync
} from 'expo-notifications'
import type {NotificationResponse} from 'expo-notifications'

import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme} from '@deslop/components/native/theme'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {DeployApp} from '#app'
import {DeployRoute, isDetail, layerDeploy} from '#reads'

import {ItemId} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {ProcessDuo} from '#processes/iphone.ts'
import {NotificationPhone} from '#push/screen.ts'
import {IPhoneWorkspace} from '#workspace/iphone.ts'

type Token = typeof Token.Type
const Token = Schema.Struct({data: Schema.String, type: Schema.Literal('ios')})
type Payload = typeof Payload.Type
const Payload = Schema.Struct({item: ItemId})

function listen(register: () => {remove: () => void}) {
	return Effect.acquireRelease(Effect.sync(register), subscription => Effect.sync(() => subscription.remove()))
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
			const permission = Option.getOrUndefined(
				yield* Effect.option(
					Effect.tryPromise({
						catch: cause =>
							DeployError.make({cause: Option.some(cause), message: 'Notification permission could not be read'}),
						try: () => requestPermissionsAsync()
					})
				)
			)
			if (permission?.granted !== true) return
			function record(reply: unknown) {
				const device = Option.getOrUndefined(Schema.decodeUnknownOption(Token)(reply))
				if (device !== undefined) Queue.offerUnsafe(queue, {value: device.data})
			}
			yield* listen(() => addPushTokenListener(record))
			yield* Effect.tap(
				Effect.option(
					Effect.tryPromise({
						catch: cause =>
							DeployError.make({cause: Option.some(cause), message: 'Notification token could not be read'}),
						try: () => getDevicePushTokenAsync()
					})
				),
				result => Effect.sync(() => Option.map(result, record))
			)
		})
	)
})

const system = expoUi(expoUiPackage.version)

const App = DeployApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => ProcessDuo(h, system, fullyOpen => IPhoneWorkspace(h, screen, scheme, system, {fullyOpen})))
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(DeployRoute)),
		Layer.provideMerge(
			layerDeploy,
			Layer.merge(
				notificationPhone,
				layerIPhoneShell({keepView: true, name: 'deploy', replace: isDetail, route: DeployRoute})
			)
		)
	)
)

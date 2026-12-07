// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option, pipe} from 'effect'

import {Router} from 'effect/ui'
import {WebBrowserResultType, openAuthSessionAsync} from 'expo-web-browser'

import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {GatewayApp} from '#app'
import {GatewayRoute, Open, layerGateway} from '#reads'

import {Directory} from '#gateway/iphone.ts'
import {readNativeConnectReturn} from '#grants/contract.ts'

const origins = iphoneOrigins('gateway')

const App = GatewayApp(Native.vocabulary, (h, screen) => Directory(h, screen))

// Use Gateway’s existing callback to finish the browser session on this row and range.
const layerActions = Open.toLayer(request => {
	const start = new URL(`${origins.appOrigin}${request.path}`)
	start.searchParams.set('native', '1')
	return Effect.gen(function* () {
		const result = yield* Effect.tryPromise({
			catch: cause =>
				AuthError.make({
					cause: Option.some(cause),
					message: 'Could not open the server’s authorization page',
					reason: AuthReason.cases.Failed.make({})
				}),
			try: () => openAuthSessionAsync(start.href, `${origins.scheme}://`)
		})
		if (result.type === WebBrowserResultType.CANCEL || result.type === WebBrowserResultType.DISMISS) {
			return Option.some({connection: request.id, outcome: 'cancelled' as const, period: request.period})
		}
		if (result.type !== 'success') {
			return yield* AuthError.make({
				cause: Option.none(),
				message: 'Gateway could not confirm the connection',
				reason: AuthReason.cases.Failed.make({})
			})
		}
		return yield* pipe(
			readNativeConnectReturn(result.url),
			Option.filter(returned => returned.connection === request.id && returned.period === request.period),
			Option.match({
				onNone: () =>
					AuthError.make({
						cause: Option.none(),
						message: 'Gateway could not confirm the connection',
						reason: AuthReason.cases.Failed.make({})
					}),
				onSome: Effect.succeedSome
			})
		)
	})
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(GatewayRoute)),
		layerGateway.pipe(
			Layer.provideMerge(layerActions),
			Layer.provideMerge(layerIPhoneShell({keepView: true, name: 'gateway', route: GatewayRoute}))
		)
	)
)

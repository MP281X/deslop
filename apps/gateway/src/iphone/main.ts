import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option, pipe} from 'effect'

import {Router} from 'effect/ui'
import {WebBrowserResultType, openAuthSessionAsync} from 'expo-web-browser'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'

import {Directory} from '#gateway/iphone.ts'
import {readNativeConnectReturn} from '#grants/contract.ts'

const origins = iphoneOrigins('gateway')

const App = GatewayApp(Native.vocabulary, (h, screen) => Directory(h, screen))

// Use Gateway’s existing callback to finish the browser session on this row and range.
const layerActions = Layer.mergeAll(
	Open.toLayer(request => {
		const start = new URL(`${origins.appOrigin}${request.path}`)
		start.searchParams.set('native', '1')
		return Effect.gen(function* () {
			const result = yield* Effect.tryPromise({
				catch: cause => AuthError.make({cause, message: 'Could not open the server’s authorization page'}),
				try: () => openAuthSessionAsync(start.href, `${origins.scheme}://`)
			})
			if (result.type === WebBrowserResultType.CANCEL || result.type === WebBrowserResultType.DISMISS) {
				return {connection: request.id, outcome: 'cancelled', period: request.period} as const
			}
			if (result.type !== 'success') return yield* AuthError.make({message: 'Gateway could not confirm the connection'})
			return yield* pipe(
				readNativeConnectReturn(result.url),
				Option.filter(returned => returned.connection === request.id && returned.period === request.period),
				Option.match({
					onNone: () => AuthError.make({message: 'Gateway could not confirm the connection'}),
					onSome: Effect.succeed
				})
			)
		})
	}),
	Copy.toLayer(() =>
		Effect.try({
			catch: cause => AuthError.make({cause, message: 'Couldn’t copy MCP URL'}),
			try: () => Clipboard.setString(`${origins.appOrigin}/mcp`)
		})
	)
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(GatewayRoute)),
		pipe(
			layerGateway,
			Layer.provideMerge(layerActions),
			Layer.provideMerge(layerIPhoneShell({keepView: true, name: 'gateway', route: GatewayRoute}))
		)
	)
)

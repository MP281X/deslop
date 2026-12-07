// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its XHR itself.
import 'react-native/Libraries/Core/setUpXHR'

import {NativeApp} from '@effect/ui-native'

import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {CopyTrace, ScopeRoute, layerScope, levelOf} from '#reads'

import {TelemetryError} from '#telemetry/contract.ts'
import {ScopeIPhoneApp} from '#workspace/iphone.ts'

const clipboard = CopyTrace.toLayer(request =>
	Effect.try({
		catch: cause => TelemetryError.make({cause: Option.some(cause), message: 'Couldn’t copy trace link'}),
		try: () => Clipboard.setString(new URL(request.path, iphoneOrigins('scope').appOrigin).href)
	})
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(ScopeIPhoneApp, Router.props(ScopeRoute)),
		Layer.provideMerge(
			layerScope,
			Layer.merge(
				clipboard,
				layerIPhoneShell({
					keepView: true,
					name: 'scope',
					replace: route => levelOf(route.search, {iphone: false}) > 0,
					route: ScopeRoute
				})
			)
		)
	)
)

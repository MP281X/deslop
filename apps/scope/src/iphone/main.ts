import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'
import Clipboard from 'react-native/Libraries/Components/Clipboard/Clipboard'

import {registerPhone} from '@deslop/components/native/app'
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

registerPhone(ScopeIPhoneApp, Router.props(ScopeRoute), app =>
	Layer.provide(
		app,
		Layer.provideMerge(
			layerScope,
			Layer.merge(
				clipboard,
				layerIPhoneShell({
					keepView: true,
					name: 'scope',
					notifications: true,
					replace: route => levelOf(route.search) > 0,
					route: ScopeRoute
				})
			)
		)
	)
)

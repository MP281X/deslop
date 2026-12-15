import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {ScopeRoute, layerScope, levelOf} from '#reads'

import {ScopeIPhoneApp} from '#workspace/iphone.ts'

registerPhone(ScopeIPhoneApp, Router.props(ScopeRoute), app =>
	Layer.provide(
		app,
		Layer.provideMerge(
			layerScope,
			layerIPhoneShell({
				name: 'scope',
				notifications: true,
				replace: route => levelOf(route.search) > 0,
				route: ScopeRoute
			})
		)
	)
)

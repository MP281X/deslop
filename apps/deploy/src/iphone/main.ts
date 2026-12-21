import {Function, Layer} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'

import {Workspace} from '#workspace/iphone.ts'

registerPhone(
	elements => DeployApp(elements, (h, screen) => Workspace(h, screen)),
	Router.props(DeployRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(
				layerDeploy,
				layerIPhoneShell({name: 'deploy', notifications: true, replace: Function.constFalse, route: DeployRoute})
			)
		)
)

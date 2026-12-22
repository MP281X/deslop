import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {registerPhone} from '@deslop/components/native/app'
import {NativeTheme} from '@deslop/components/native/theme'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {App} from '#app'
import {GatewayRoute, layerGateway} from '#reads'

import {Workspace} from '#home/iphone.ts'
import {gatewayScreen} from '#home/screen.ts'

registerPhone(
	elements => App(elements, (h, screen) => NativeTheme(h, theme => Workspace(h, gatewayScreen(screen), theme))),
	Router.props(GatewayRoute),
	app =>
		Layer.provide(
			app,
			Layer.provideMerge(layerGateway, layerIPhoneShell({name: 'gateway', notifications: true, route: GatewayRoute}))
		)
)

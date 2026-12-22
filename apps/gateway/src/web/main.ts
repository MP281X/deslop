import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {App} from '#app'
import {GatewayRoute, layerGateway} from '#reads'

import {gatewayScreen} from '#home/screen.ts'
import {Workspace} from '#home/web.ts'

mountPage(GatewayRoute, root =>
	Layer.provide(
		mountWeb(
			elements => App(elements, (h, screen) => Workspace(h, gatewayScreen(screen))),
			Router.props(GatewayRoute),
			root
		),
		Layer.provideMerge(layerGateway, layerWebShell('gateway', {signIn: 'manual', snapshots: ['/']}))
	)
)

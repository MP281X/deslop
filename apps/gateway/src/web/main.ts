import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {GatewayApp} from '#app'
import {GatewayRoute, Open, layerGateway} from '#reads'

import {Directory} from '#gateway/web.ts'

// The page leaves for the gateway's own address.
const layerActions = Open.toLayer(request =>
	Effect.as(
		leaveForSignIn(() => location.assign(request.path)),
		Option.none()
	)
)

mountPage(GatewayRoute, root =>
	Layer.provide(
		mountWeb(elements => GatewayApp(elements, (h, screen) => Directory(h, screen)), Router.props(GatewayRoute), root),
		Layer.provideMerge(layerGateway, Layer.merge(layerActions, layerWebShell('gateway', {snapshots: ['/']})))
	)
)

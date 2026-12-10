import {Effect, Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'

import {DeployPage} from '#workspace/web.ts'

mountPage(DeployRoute, root =>
	Layer.provide(
		mountWeb(elements => DeployApp(elements, DeployPage), Router.props(DeployRoute), root),
		Layer.provideMerge(
			layerDeploy,
			Layer.merge(
				layerWebShell('deploy', {snapshots: ['/']}),
				OpenUrl.toLayer(request =>
					Effect.sync(() => {
						if (URL.canParse(request.url) && new URL(request.url).origin === 'https://scope.mp281x.xyz') {
							window.open(request.url, '_blank', 'noreferrer')
						}
					})
				)
			)
		)
	)
)

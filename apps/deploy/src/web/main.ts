import {Effect, Layer} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'

import {DeployPage} from '#workspace/web.ts'

const App = DeployApp(Html.vocabulary, DeployPage)

mountPage(DeployRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(DeployRoute), root),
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

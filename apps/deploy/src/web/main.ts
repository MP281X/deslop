import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'

import {DeployPage} from '#workspace/web.ts'

mountPage(DeployRoute, root =>
	Layer.provide(
		mountWeb(elements => DeployApp(elements, DeployPage), Router.props(DeployRoute), root),
		Layer.provideMerge(layerDeploy, layerWebShell('deploy', {snapshots: ['/']}))
	)
)

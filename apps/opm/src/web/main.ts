import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp} from '#app.ts'
import {layerOpm} from '#reads.ts'

import {OpmPage} from '#bookshelf/web.ts'
import {OpmRoute} from '#library/screen.ts'

mountPage(OpmRoute, root =>
	Layer.provide(
		mountWeb(elements => OpmApp(elements, OpmPage), Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, layerWebShell('opm', {signIn: 'manual', snapshots: ['/']}))
	)
)

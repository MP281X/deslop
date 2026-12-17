import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {ItemsApp} from '#app'
import {AppRoute, layerReads} from '#reads'

import {Workspace} from '#items/web.ts'

mountPage(AppRoute, root =>
	Layer.provide(
		mountWeb(elements => ItemsApp(elements, Workspace), Router.props(AppRoute), root),
		Layer.provideMerge(layerReads, layerWebShell('template-app', {snapshots: ['/']}))
	)
)

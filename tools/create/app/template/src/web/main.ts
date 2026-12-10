import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {ItemsApp} from '#app'
import {AppRoute, layerReads} from '#reads'

import {Workspace} from '#items/web.ts'

const drawing = webComponents<never>({hue: hues.deploy})

mountPage(AppRoute, root =>
	Layer.provide(
		mountWeb(
			elements => ItemsApp(elements, (h, screen) => Workspace(h, screen, drawing)),
			Router.props(AppRoute),
			root
		),
		Layer.provideMerge(layerReads, layerWebShell('template-app'))
	)
)

import {Layer} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {ItemsApp} from '#app'
import {AppRoute, layerReads} from '#reads'

import {Workspace} from '#items/web.ts'

const drawing = webComponents<never>({hue: hues.deploy})

const App = ItemsApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

mountPage(AppRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(AppRoute), root),
		Layer.provideMerge(layerReads, layerWebShell('template-app'))
	)
)

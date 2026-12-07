import './opm.css'

import {Layer, Stream} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp} from '#app'
import {layerOpm, ChapterTokens} from '#reads'

import {OpmPage} from '#bookshelf/web.ts'
import {OpmRoute} from '#library/screen.ts'

const App = OpmApp(Html.vocabulary, OpmPage)

const layerTokens = Layer.succeed(ChapterTokens, Stream.empty)

mountPage(OpmRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, Layer.merge(layerTokens, layerWebShell('opm', {signIn: 'manual', snapshots: ['/']})))
	)
)

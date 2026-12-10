import {Layer, Stream} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp} from '#app'
import {layerOpm, ChapterTokens} from '#reads'

import {OpmPage} from '#bookshelf/web.ts'
import {OpmRoute} from '#library/screen.ts'

const layerTokens = Layer.succeed(ChapterTokens, Stream.empty)

mountPage(OpmRoute, root =>
	Layer.provide(
		mountWeb(elements => OpmApp(elements, OpmPage), Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, Layer.merge(layerTokens, layerWebShell('opm', {signIn: 'manual', snapshots: ['/']})))
	)
)

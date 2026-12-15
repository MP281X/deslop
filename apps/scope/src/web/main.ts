import {Layer} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {ScopeRoute, layerScope} from '#reads'

import {ScopeWebApp} from '#workspace/web.ts'

// Scope does not trace itself.
mountPage(ScopeRoute, root =>
	Layer.provide(
		mountWeb(ScopeWebApp, Router.props(ScopeRoute), root),
		Layer.provideMerge(layerScope, layerWebShell('scope', {snapshots: ['/'], telemetry: false}))
	)
)

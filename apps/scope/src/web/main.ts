import {Effect, Layer, Option} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {CopyTrace, ScopeRoute, layerScope} from '#reads'

import {TelemetryError} from '#telemetry/contract.ts'
import {ScopeWebApp} from '#workspace/web.ts'

const clipboard = CopyTrace.toLayer(request =>
	Effect.tryPromise({
		catch: cause => TelemetryError.make({cause: Option.some(cause), message: 'Couldn’t copy trace link'}),
		try: () => navigator.clipboard.writeText(new URL(request.path, location.origin).href)
	})
)

// Scope does not trace itself.
mountPage(ScopeRoute, root =>
	Layer.provide(
		BrowserHost.mount(ScopeWebApp, Router.props(ScopeRoute), root),
		Layer.provideMerge(layerScope, Layer.merge(clipboard, layerWebShell('scope', {snapshots: ['/'], telemetry: false})))
	)
)

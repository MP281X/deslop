import {Effect, Layer, Option, Stream} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import {Handset} from '#board/screen.ts'
import {droppedBookings, pastedFiles} from '#capture/web.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import {TripsPage} from '#workspace/web.ts'

const App = TripsApp(Html.vocabulary, TripsPage)

// The page opens a link by leaving for it and reads the pasted file itself.
const layerActions = Layer.succeed(Handset, {
	activation: Stream.empty,
	clipboard: Option.none(),
	committed: Option.none(),
	drop: Option.some(droppedBookings),
	notifications: Stream.empty,
	openDocument: document =>
		Effect.sync(() => {
			const url = URL.createObjectURL(new Blob([new Uint8Array(document.data)], {type: document.mime}))
			window.open(url, '_blank', 'noopener')
		}),
	openUrl: url => Effect.sync(() => location.assign(url)),
	paste: pastedFiles,
	pick: Effect.succeedNone,
	push: Option.none()
})

mountPage(TripsRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(TripsRoute), root),
		Layer.provideMerge(
			layerTrips,
			Layer.merge(layerWebShell('trips', {signIn: 'manual', snapshots: ['/', '/day/', '/flight/']}), layerActions)
		)
	)
)

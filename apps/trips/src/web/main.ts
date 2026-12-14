import {Effect, Layer, Option, Stream} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import {Handset} from '#board/screen.ts'
import {droppedBookings, pastedBookings} from '#capture/web.ts'
import type {BookingDocument, DocumentId} from '#flights/contract.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import {TripsPage} from '#workspace/web.ts'

// The page opens a link by leaving for it and reads what is pasted itself.
const layerActions = Layer.succeed(Handset, {
	activation: Stream.empty,
	checkDistance() {
		return Effect.void
	},
	drop: Option.some(droppedBookings),
	keepDocuments() {
		return Effect.void
	},
	openDocument: Effect.fnUntraced(function* <E>(_id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
		const document = yield* read
		const url = URL.createObjectURL(new Blob([new Uint8Array(document.data)], {type: document.mime}))
		window.open(url, '_blank', 'noopener')
		// The tab has read the ticket long before then; the page keeps no copy of it.
		yield* Effect.sync(() => URL.revokeObjectURL(url)).pipe(Effect.delay('1 minute'), Effect.forkDetach)
	}),
	openUrl(url) {
		return Effect.sync(() => location.assign(url))
	},
	paste: pastedBookings,
	push: Option.none(),
	restoreActivities: Option.none(),
	// The page keeps no tickets of its own.
	savedDocuments: Stream.empty,
	shares: Option.none()
})

mountPage(TripsRoute, root =>
	Layer.provide(
		mountWeb(elements => TripsApp(elements, TripsPage), Router.props(TripsRoute), root),
		Layer.provideMerge(
			layerTrips,
			Layer.merge(layerWebShell('trips', {signIn: 'manual', snapshots: ['/', '/day/', '/flight/']}), layerActions)
		)
	)
)

import {Array, Effect, Function, Layer, Option, Stream, pipe} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {TripsApp} from '#app'
import {layerTrips} from '#reads'

import {Handset} from '#board/screen.ts'
import {ticketCodes} from '#code/web.ts'
import {FlightsError} from '#flights/contract.ts'
import type {BookingDocument, DocumentId, TicketPage} from '#flights/contract.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import type {TicketCode} from '#tickets/shared.ts'
import {TripsPage} from '#workspace/web.ts'

function blobOf(ticket: BookingDocument) {
	return new Blob([new Uint8Array(ticket.data)], {type: ticket.mime})
}

function leasedUrl(blob: Blob) {
	return Effect.acquireRelease(
		Effect.sync(() => URL.createObjectURL(blob)),
		url => Effect.sync(() => URL.revokeObjectURL(url))
	)
}

const previewDocument = Effect.fnUntraced(function* <E>(
	_id: DocumentId,
	read: Effect.Effect<BookingDocument, E>,
	rendered: Effect.Effect<readonly TicketPage[], E>
) {
	const ticket = yield* read
	const uri = yield* leasedUrl(blobOf(ticket))
	const pages = yield* ticket.mime === 'application/pdf'
		? rendered.pipe(Effect.option, Effect.map(Option.getOrElse(Array.empty<TicketPage>)))
		: Effect.succeed(Array.empty<TicketPage>())
	return {
		pages: yield* Effect.forEach(
			pages,
			page =>
				Effect.map(leasedUrl(new Blob([new Uint8Array(page.image)], {type: 'image/jpeg'})), src => ({
					src,
					text: page.text
				})),
			{concurrency: 1}
		),
		uri
	}
})

function scanTicket(ticket: {pages: readonly TicketCode[]; uri: string}) {
	return ticketCodes(Array.isReadonlyArrayEmpty(ticket.pages) ? [{src: ticket.uri, text: ''}] : ticket.pages)
}

function turned(to: DocumentVisibilityState) {
	return pipe(
		Stream.fromEventListener(document, 'visibilitychange'),
		Stream.filter(() => document.visibilityState === to),
		Stream.map(Function.constVoid)
	)
}

const openWallet = Effect.fnUntraced(function* <E>(id: DocumentId, read: Effect.Effect<BookingDocument, E>) {
	const url = URL.createObjectURL(blobOf(yield* read))
	const link = document.createElement('a')
	link.href = url
	link.download = `ticket-${id}.pkpass`
	link.click()
	yield* Effect.sync(() => URL.revokeObjectURL(url)).pipe(Effect.delay('1 minute'), Effect.forkDetach)
})

// The web host reads each ticket from the server as its trip opens and keeps none; it opens Apple Maps links directly.
const layerActions = Layer.succeed(Handset, {
	activation: turned('visible'),
	clearDocuments: Effect.void,
	keepDocuments() {
		return Effect.void
	},
	leaving: turned('hidden'),
	openDocument: openWallet,
	openUrl(url) {
		return Effect.sync(() => location.assign(url))
	},
	previewDocument,
	restoreActivities: Option.none(),
	savedDocuments: Stream.empty,
	shares: Option.none(),
	ticketCodes: scanTicket
})

// Tickets an earlier version kept in the browser go with it.
const forgetTickets = Layer.effectDiscard(
	Effect.ignore(
		Effect.tryPromise({
			catch: cause => FlightsError.make({cause: Option.some(cause), message: 'Old tickets could not be removed.'}),
			try: () => caches.delete('trips-tickets-v1')
		}),
		{log: 'Warn', message: 'Old tickets could not be removed'}
	)
)

mountPage(TripsRoute, root =>
	Layer.provide(
		mountWeb(elements => TripsApp(elements, TripsPage), Router.props(TripsRoute), root),
		Layer.provideMerge(
			layerTrips,
			Layer.mergeAll(layerWebShell('trips', {signIn: 'manual', snapshots: ['/', '/day/']}), layerActions, forgetTickets)
		)
	)
)

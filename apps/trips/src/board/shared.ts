import {Array, DateTime, Option, Order, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {listReducer} from '@deslop/runtime/shared/list'

import type {FlightsReadFailure} from '#reads'

import type {BookingImport, Flight, FlightDocument, ReadBoard} from '#flights/contract.ts'
import {byDeparture} from '#flights/shared.ts'

export const reduceFlights = listReducer(byDeparture, (flight: Flight) => flight.id)

export function documentKey(row: FlightDocument) {
	return `${row.flightId}:${row.id}`
}

export const reduceDocuments = listReducer(
	Order.mapInput(Order.flip(DateTime.Order), (row: FlightDocument) => row.addedAt),
	documentKey
)

export function changed(patch: {removed: readonly unknown[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

// Only a cut not already on the board gets the acknowledged write; the live stream remains authoritative.
export function applyBooking(board: ReadBoard, booking: BookingImport): ReadBoard {
	if (
		booking.replayed ||
		Option.exists(board.cut, cut => cut.epoch !== booking.cut.epoch || cut.revision >= booking.cut.revision)
	) {
		return board
	}
	const patch = {removed: booking.receipt.removed.ids, upserted: booking.upserted}
	const docPatch = {
		removed: pipe(
			board.documents,
			Array.filter(doc => Array.contains(booking.receipt.removed.ids, doc.flightId)),
			Array.map(documentKey)
		),
		upserted: booking.documents
	}
	if (!changed(patch) && !changed(docPatch)) return board
	return {
		...board,
		cut: Option.some(booking.cut),
		documents: changed(docPatch) ? reduceDocuments(board.documents, {...docPatch, reset: false}) : board.documents,
		flights: changed(patch) ? reduceFlights(board.flights, {...patch, reset: false}) : board.flights
	}
}

// A failed subscription can carry the board seen before a save. Keep the error and the newer acknowledgement together.
export function withAcknowledgement(
	arriving: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>,
	saved: Option.Option<ReadBoard>
) {
	if (AsyncResult.isFailure(arriving) && isDeniedCause(arriving.cause)) return arriving
	return Option.match(saved, {
		onNone: () => arriving,
		onSome: board =>
			AsyncResult.map(arriving, found =>
				Option.exists(
					Option.all([found.cut, board.cut]),
					cuts => cuts[0].epoch === cuts[1].epoch && cuts[0].revision < cuts[1].revision
				)
					? board
					: found
			)
	})
}

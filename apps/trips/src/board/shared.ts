import {Array, DateTime, HashSet, Option, Order, pipe} from 'effect'

import {listReducer} from '@deslop/runtime/shared/list'

import {FlightDocument, ReadBoard} from '#flights/contract.ts'
import type {BookingImport, Flight} from '#flights/contract.ts'
import {byDeparture} from '#flights/shared.ts'

export const reduceFlights = listReducer(byDeparture, (flight: Flight) => flight.id, Order.String)

export const reduceDocuments = listReducer(
	Order.mapInput(Order.flip(DateTime.Order), (row: FlightDocument) => row.addedAt),
	FlightDocument.key,
	Order.Tuple([Order.String, Order.String])
)

export function changed(patch: {removed: readonly unknown[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

// Only a cut not already on the board gets the acknowledged write; the live stream remains authoritative.
export function applyBooking(board: ReadBoard, booking: BookingImport) {
	if (
		booking.replayed ||
		Option.exists(board.cut, cut => cut.epoch !== booking.cut.epoch || cut.revision >= booking.cut.revision)
	) {
		return board
	}
	const patch = {removed: booking.receipt.removed.ids, upserted: booking.upserted}
	const removed = HashSet.fromIterable(patch.removed)
	const docPatch = {
		removed: pipe(
			board.documents,
			Array.filter(doc => HashSet.has(removed, doc.flightId)),
			Array.map(FlightDocument.key)
		),
		upserted: booking.documents
	}
	if (!changed(patch) && !changed(docPatch)) return board
	return ReadBoard.make({
		cut: Option.some(booking.cut),
		documents: changed(docPatch) ? reduceDocuments(board.documents, {...docPatch, reset: false}) : board.documents,
		flights: changed(patch) ? reduceFlights(board.flights, {...patch, reset: false}) : board.flights
	})
}

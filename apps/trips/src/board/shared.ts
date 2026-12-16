import {Array, DateTime, Order} from 'effect'

import {listReducer} from '@deslop/runtime/shared/list'

import {FlightDocument} from '#flights/contract.ts'
import type {Flight} from '#flights/contract.ts'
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

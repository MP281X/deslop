import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {dayBlock, noTrips} from '#home/web.ts'
import type {Itinerary} from '#itinerary/screen.ts'

export const ITINERARY: AppUri = 'ui://trips/itinerary'

// The next travel day's rail, as the open day draws it, or the list's own line when nothing is coming.
export function itineraryView(h: WebHost, flights: Itinerary) {
	return Option.match(Array.head(flights.upcoming), {
		onNone: () => noTrips(h, flights),
		onSome: day => dayBlock(h, day)
	})
}

export const itineraryResource = layerMcpView({name: 'Itinerary', tool: 'show_itinerary', uri: ITINERARY})

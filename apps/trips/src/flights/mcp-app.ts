import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const ITINERARY: AppUri = 'ui://trips/itinerary'

export const itineraryResource = layerMcpView({
	name: 'Itinerary',
	read: 'itinerary_legs',
	tool: 'show_itinerary',
	uri: ITINERARY
})

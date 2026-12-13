import {ByteSize, Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'

import {AiGateway} from '@deslop/runtime/server/ai'
import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {ActivitiesRpcs} from '#activities/contract.ts'
import {Activities} from '#activities/server.ts'
import {Extractor} from '#flights/extractor.ts'
import {flightsHandlers, flightsHttp} from '#flights/handlers.ts'
import {itineraryResource} from '#flights/mcp-app.ts'
import {itineraryToolHandlers, itineraryTools} from '#flights/mcp.ts'
import {Flights, Places} from '#flights/server.ts'
import {pushHandlers} from '#push/handlers.ts'
import {Push} from '#push/server.ts'
import {Rounds} from '#rounds/server.ts'
import {FlightAware} from '#tracking/flightaware.ts'
import {Tracking, Trains} from '#tracking/server.ts'
import icon from '#web/icon.svg'

runApp({
	icon,
	// A pasted ticket travels in one frame: up to 4 MB of image, plus framing.
	maxFrameSize: ByteSize.mebibytes(5),
	routes: Layer.mergeAll(
		layerRpc({
			group: RpcContracts,
			handlers: Layer.mergeAll(
				ActivitiesRpcs.toLayerHandler(
					'activities.running',
					Activities.useSync(activities => activities.running)
				),
				flightsHandlers,
				pushHandlers
			)
		}),
		flightsHttp,
		layerMcp({
			instructions:
				'show_itinerary shows the coming trip legs and what changed in them; it never names travellers, booking codes, tickets or documents.',
			registrations: McpServer.toolkit(itineraryTools).pipe(
				Layer.provide(itineraryToolHandlers),
				Layer.merge(itineraryResource)
			)
		})
	).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.provideMerge(Rounds.layer, Layer.provideMerge(Activities.layer, Push.layer)),
				Layer.provide(Tracking.layer, FlightAware.layer),
				Trains.layer
			)
		),
		Layer.provide(Layer.provide(Flights.layer, Layer.mergeAll(Places.layer, Extractor.layer))),
		Layer.provide(Layer.provide(Apns.layer, layerApnsClient)),
		Layer.provide(AiGateway.layer)
	),
	settings: {
		APNS_KEY_ID: {description: "The APNs signing key's id", flag: 'apns-key-id', schema: Schema.NonEmptyString},
		APNS_TEAM_ID: {
			description: 'The Apple team that owns the APNs key',
			flag: 'apns-team-id',
			schema: Schema.NonEmptyString
		}
	}
})

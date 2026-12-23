import {ByteSize, Effect, Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'
import {Digest} from 'effect/crypto'

import {AiGateway} from '@deslop/runtime/server/ai'
import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp, layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {NotificationDevices, registrationRoutes} from '@deslop/runtime/server/notifications'

import {RpcContracts} from '#contracts'

import icon from './icon.svg'

import {ActivitiesRpcs} from '#activities/contract.ts'
import {Activities} from '#activities/server.ts'
import {Extractor} from '#flights/extractor.ts'
import {flightsHandlers, flightsHttp} from '#flights/handlers.ts'
import {itineraryResource} from '#flights/mcp-app.ts'
import {itineraryToolHandlers, itineraryTools} from '#flights/mcp.ts'
import {Flights, Places} from '#flights/server.ts'
import {Rounds} from '#rounds/server.ts'
import {FlightAware} from '#tracking/flightaware.ts'
import {Tracking, Trains} from '#tracking/server.ts'

// A round follows each registration, so a phone that registers inside a flight's window gets its Live Activity and the alerts it is owed at once; activities start only this way.
const layerRegistration = Layer.provide(
	layerHttp(
		Effect.gen(function* () {
			const activities = yield* Activities
			const rounds = yield* Rounds
			return yield* registrationRoutes({
				app: 'trips',
				registered: device => Effect.andThen(activities.clearStartHold(device), rounds.registered),
				told: Effect.succeed([])
			})
		})
	),
	Digest.layerWebCrypto
)

runApp({
	icon,
	// A ticket travels in one frame: up to 4 MB of image, plus framing.
	maxFrameSize: ByteSize.mebibytes(5),
	routes: Layer.mergeAll(
		layerRpc({
			group: RpcContracts,
			handlers: Layer.mergeAll(
				ActivitiesRpcs.toLayerHandler(
					'activities.running',
					Activities.useSync(activities => activities.running)
				),
				flightsHandlers
			)
		}),
		flightsHttp,
		layerRegistration,
		layerMcp({
			instructions:
				'show_itinerary shows the coming trains and what changed on them; it never names travellers, booking codes, tickets or documents.',
			registrations: McpServer.toolkit(itineraryTools).pipe(
				Layer.provide(itineraryToolHandlers),
				Layer.merge(itineraryResource)
			)
		})
	).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.provideMerge(Rounds.layer, Layer.provideMerge(Activities.layer, NotificationDevices.layer)),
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

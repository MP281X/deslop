import {ByteSize, DateTime, Effect, Layer} from 'effect'

import {Toolkit} from 'effect/ai'
import {Digest} from 'effect/crypto'

import {AiGateway} from '@deslop/runtime/server/ai'
import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {NotificationDevices, registrationRoutes} from '@deslop/runtime/server/notifications'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {layerWidget} from '@deslop/runtime/server/widget'

import {RpcContracts} from '#contracts.ts'

import icon from './icon.svg'

import {ActivitiesRpcs} from '#activities/contract.ts'
import {Activities} from '#activities/server.ts'
import {factsToolHandlers, factsTools} from '#facts/mcp.ts'
import {Facts} from '#facts/server.ts'
import {FlightAware} from '#flightaware/server.ts'
import {itineraryToolHandlers, itineraryTools} from '#itinerary/mcp.ts'
import {TripsWidget, tripsWidget} from '#itinerary/widget.ts'
import {Extractor} from '#rides/extractor.ts'
import {ridesHandlers, ridesHttp} from '#rides/handlers.ts'
import {Rides, Places} from '#rides/server.ts'
import {Rounds} from '#rounds/server.ts'
import {Tracking} from '#tracking/server.ts'

// A round follows each registration, so a phone that registers inside a ride's window gets its Live Activity and the alerts it is owed at once; activities start only this way.
const layerRegistration = Layer.provide(
	layerHttp(
		Effect.gen(function* () {
			const activities = yield* Activities
			const rounds = yield* Rounds
			return yield* registrationRoutes({
				access: 'user',
				registered: device => Effect.andThen(activities.clearStartHold(device), rounds.registered)
			})
		})
	),
	Digest.layerWebCrypto
)

// One airport list and one FlightAware allowance for everybody.
const shared = Layer.merge(Places.layer, FlightAware.layer)

runApp({
	access: 'user',
	icon,
	// A ticket travels in one frame: up to 4 MB of image, plus framing.
	maxFrameSize: ByteSize.mebibytes(5),
	routes: Layer.mergeAll(
		layerRpc({
			group: RpcContracts,
			handlers: Layer.mergeAll(
				ActivitiesRpcs.toLayerHandler(
					'activities.running',
					Rounds.useSync(rounds => rounds.running)
				),
				ridesHandlers
			)
		}),
		ridesHttp,
		layerWidget(
			TripsWidget,
			Effect.map(Rides, rides => Effect.zipWith(rides.list, DateTime.now, tripsWidget)),
			'user'
		),
		layerRegistration,
		layerMcp({
			access: {read_travel_facts: 'user', save_travel_fact: 'user', show_itinerary: 'user'},
			handlers: Layer.merge(itineraryToolHandlers, Layer.provide(factsToolHandlers, Facts.layer)),
			instructions:
				'Before looking for a flight, train, bus or stay, comparing prices or planning a trip, call read_travel_facts: it says how the user travels, so ask only what it leaves out. show_itinerary lists coming rides, their times, stops, numbers and changes; it never names booking codes, tickets or documents.',
			toolkit: Toolkit.merge(itineraryTools, factsTools)
		})
	).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.provideMerge(Rounds.layer, Layer.provideMerge(Activities.layer, NotificationDevices.layer)),
				Tracking.layer
			)
		),
		Layer.provide(Layer.provide(Rides.layer, Extractor.layer)),
		Layer.provide(Layer.provide(Apns.layer, layerApnsClient)),
		Layer.provide(AiGateway.layer)
	),
	shared
})

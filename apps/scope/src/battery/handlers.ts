import {Effect} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {BATTERY_PATH, BatteryExport} from '@deslop/runtime/shared/battery'

import {Battery} from './server.ts'

// Only the admin's phone, unlike the rest an app tells Scope: these figures can call an app odd.
export const batteryHttp = layerHttp(
	Effect.gen(function* () {
		const battery = yield* Battery
		const save = HttpServerRequest.schemaBodyJson(BatteryExport).pipe(
			Effect.flatMap(battery.save),
			Effect.as(HttpServerResponse.empty()),
			// The phone keeps what was not taken.
			Effect.catchTags({
				HttpServerError: () => Effect.succeed(HttpServerResponse.empty({status: 400})),
				SchemaError: () => Effect.succeed(HttpServerResponse.empty({status: 400})),
				TelemetryError: () => Effect.succeed(HttpServerResponse.empty({status: 503}))
			})
		)
		return [route.admin('POST', BATTERY_PATH, save)]
	})
)

import {Effect} from 'effect'

import {ActivityRpcs} from './contract.ts'

import {Telemetry} from '#telemetry/server.ts'

export const activityHandlers = ActivityRpcs.toLayer(
	Effect.map(Telemetry, telemetry => ({'activity.watch': range => telemetry.watchActivity(range)}))
)

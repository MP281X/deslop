import {Effect, Option, Redacted} from 'effect'

import {identifyRequestOf} from '@deslop/runtime/server/auth'

import {PushRpcs} from './contract.ts'
import {ServiceAlerts} from './server.ts'

export const pushHandlers = PushRpcs.toLayer(
	Effect.map(ServiceAlerts, alerts => ({
		'push.register': (device, options) =>
			alerts.register(device, Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value))
	}))
)

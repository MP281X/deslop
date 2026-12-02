import {Effect} from 'effect'

import {identifyRequestOf} from '@deslop/runtime/server/auth'

import {PushRpcs} from './contract.ts'
import {ServiceAlerts} from './server.ts'

export const pushHandlers = PushRpcs.toLayer(
	Effect.map(ServiceAlerts, alerts => ({
		'push.register': (device, options) => alerts.register(device, identifyRequestOf(options.headers, 'verify').session)
	}))
)

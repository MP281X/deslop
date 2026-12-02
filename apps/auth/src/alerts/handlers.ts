import {Effect} from 'effect'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {CurrentAdmin} from '@deslop/runtime/shared/auth'

import {AlertsRpcs} from './contract.ts'
import {Alerts} from './server.ts'

export const alertsHandlers = AlertsRpcs.toLayer(
	Effect.map(Alerts, alerts => ({
		'alerts.register': Effect.fnUntraced(function* (input, options) {
			yield* alerts.register(yield* CurrentAdmin, input.token, identifyRequestOf(options.headers, 'verify').session)
		})
	}))
)

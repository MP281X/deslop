import {Effect, Option, Redacted} from 'effect'

import {identifyRequestOf} from '@deslop/runtime/server/auth'

import {PushRpcs} from './contract.ts'
import {Push} from './server.ts'

import {Activities} from '#activities/server.ts'
import {Rounds} from '#rounds/server.ts'

// A round follows each registration, so a phone that registers inside a flight's window gets its Live Activity and the alerts it is owed at once; activities start only this way.
export const pushHandlers = PushRpcs.toLayerHandler(
	'push.register',
	Effect.gen(function* () {
		const push = yield* Push
		const activities = yield* Activities
		const rounds = yield* Rounds
		return (input, options) =>
			push
				.register(input, Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value))
				.pipe(Effect.andThen(activities.clearStartHold(input)), Effect.andThen(rounds.registered))
	})
)

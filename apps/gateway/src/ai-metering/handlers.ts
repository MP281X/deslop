import {Effect, Stream} from 'effect'

import {CurrentUser} from '@deslop/runtime/shared/auth'

import {AiMeteringRpcs} from './contract.ts'
import {AiMetering} from './server.ts'

export const aiMeteringHandlers = AiMeteringRpcs.toLayer(
	Effect.gen(function* () {
		const metering = yield* AiMetering
		return AiMeteringRpcs.of({
			'ai-metering.keyUsage': input =>
				Stream.unwrap(Effect.map(CurrentUser, user => metering.keyUsage(user.id, input))),
			'ai-metering.setBudget': input => Effect.flatMap(CurrentUser, user => metering.setBudget(user.id, input)),
			'ai-metering.usage': period => Stream.unwrap(Effect.map(CurrentUser, user => metering.usage(user.id, period)))
		})
	})
)

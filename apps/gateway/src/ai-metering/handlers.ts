import {Effect, Stream} from 'effect'

import {CurrentUser} from '@deslop/runtime/shared/auth'

import {AiMeteringRpcs} from './contract.ts'
import {AiMetering, EVERYONE} from './server.ts'

export const aiMeteringHandlers = AiMeteringRpcs.toLayer(
	Effect.gen(function* () {
		const metering = yield* AiMetering
		return AiMeteringRpcs.of({
			// An admin reads everyone's spend; anyone else their own.
			'ai-metering.usage': period =>
				Stream.unwrap(Effect.map(CurrentUser, user => metering.usage(user.admin ? EVERYONE : user.id, period)))
		})
	})
)

import {Effect, Stream} from 'effect'

import {CurrentUser} from '@deslop/runtime/shared/auth'

import {AiMeteringRpcs} from './contract.ts'
import {AiMetering} from './server.ts'

export const aiMeteringHandlers = AiMeteringRpcs.toLayer(
	Effect.map(AiMetering, metering =>
		AiMeteringRpcs.of({
			'ai-metering.usage': input => Stream.unwrap(Effect.map(CurrentUser, user => metering.usage(user.id, input.range)))
		})
	)
)

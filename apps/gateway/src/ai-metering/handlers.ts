import {Effect, Option, Stream} from 'effect'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {AiMeteringRpcs} from './contract.ts'
import {AiMetering, EVERYONE} from './server.ts'

export const aiMeteringHandlers = AiMeteringRpcs.toLayer(
	Effect.gen(function* () {
		const metering = yield* AiMetering
		return AiMeteringRpcs.of({
			'ai-metering.usage': input =>
				Stream.unwrap(
					Effect.gen(function* () {
						const user = yield* CurrentUser
						const person = Option.getOrElse(input.person, () => (user.admin ? EVERYONE : user.id))
						if (person !== user.id) yield* requireAdmin(user, 'Only an admin can read someone else’s spend')
						return metering.usage(person, input.range)
					})
				)
		})
	})
)

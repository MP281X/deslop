import {Effect, Option, Stream, Struct} from 'effect'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {AiMeteringRpcs, AiUsageWindow} from './contract.ts'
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
						const spend = metering.usage(person, input.range)
						if (!user.admin || person === EVERYONE) return spend
						// An admin on one person's spend still sees what everyone's came to beside it.
						return Stream.zipLatestWith(spend, metering.usage(EVERYONE, input.range), (own, all) =>
							AiUsageWindow.make(Struct.assign(own, {people: all.people}))
						)
					})
				)
		})
	})
)

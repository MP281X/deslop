import {Cache, Duration, Effect, Equal, Exit, Function, Option} from 'effect'

import type {Registered} from '@deslop/runtime/server/notifications'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import type {Starter} from './policy.ts'

import {PushError} from '#push/contract.ts'

// A start Apple refuses holds its token, never deletes the phone, which keeps what it was told: a refusal for a while, a dead token until its phone registers again.
export const startAnswers = Effect.gen(function* () {
	// Only the last start token per app can be refused, just as only one can register.
	const refusals = yield* Cache.makeWith<string, {readonly dead: boolean; readonly token: Registered['token']}>(
		() => Effect.never,
		{
			capacity: 64,
			timeToLive: Exit.match({
				onFailure: Function.constant(Duration.zero),
				onSuccess: held => (held.dead ? Duration.infinity : Duration.minutes(15))
			})
		}
	)
	return {
		clearStartHold: Effect.fn('Activities.clearStartHold')(function* (device: Registered) {
			if (Option.isNone(device.starts)) return
			yield* Cache.invalidateWhen(refusals, device.starts.value, held => Equal.equals(device.token, held.token))
		}),
		isHeld: Effect.fnUntraced(function* (target: Starter) {
			return Option.exists(yield* Cache.getOption(refusals, target.bundle), held =>
				Equal.equals(target.device.token, held.token)
			)
		}),
		// Apple's own word for it is in the cause.
		settle: Effect.fnUntraced(function* (answer: ApnsAnswer, target: Starter) {
			if (ApnsAnswer.isAnyOf(['Accepted'])(answer)) return
			// Words too long, which no token can fix, wait too: each try costs a channel.
			if (ApnsAnswer.isAnyOf(['DeadToken', 'Refused', 'TooLarge'])(answer)) {
				const dead = ApnsAnswer.isAnyOf(['DeadToken'])(answer)
				yield* Cache.set(refusals, target.bundle, {dead, token: target.device.token})
			}
			return yield* PushError.make({cause: Option.some(answer), message: 'Apple refused the Live Activity start.'})
		})
	}
})

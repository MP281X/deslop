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
		settle: (answer: ApnsAnswer, target: Starter) =>
			ApnsAnswer.match(answer, {
				Accepted: () => Effect.void,
				ChannelGone: gone =>
					PushError.make({
						cause: Option.some(gone),
						message: 'Apple does not know the channel of the Live Activity start.'
					}),
				DeadToken: Effect.fnUntraced(function* (dead) {
					yield* Cache.set(refusals, target.bundle, {dead: true, token: target.device.token})
					return yield* PushError.make({cause: Option.some(dead), message: 'Apple rejected the Live Activity token.'})
				}),
				Refused: Effect.fnUntraced(function* (refused) {
					yield* Cache.set(refusals, target.bundle, {dead: false, token: target.device.token})
					return yield* PushError.make({cause: Option.some(refused), message: 'Apple refused the Live Activity start.'})
				}),
				Retry: retry =>
					PushError.make({cause: Option.some(retry), message: 'Apple did not accept the Live Activity start.'}),
				// The ride's words are too long, which no token can fix; each try costs a channel, so the next one waits too, unless the phone registers again.
				TooLarge: Effect.fnUntraced(function* (tooLarge) {
					yield* Cache.set(refusals, target.bundle, {dead: false, token: target.device.token})
					return yield* PushError.make({
						cause: Option.some(tooLarge),
						message: 'The Live Activity has too much text to start.'
					})
				})
			})
	}
})

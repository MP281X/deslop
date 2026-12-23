import {Cache, Effect, Equal, Option} from 'effect'

import {NotificationDevices} from '@deslop/runtime/server/notifications'
import type {Registered} from '@deslop/runtime/server/notifications'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import type {Starter} from './policy.ts'

import {PushError} from '#push/contract.ts'

// A refusal is reported without deleting the token. Give Apple time before creating another channel for that token.
export const startAnswers = Effect.gen(function* () {
	const devices = yield* NotificationDevices
	// Only the last start token per app can be refused, just as only one can register.
	const refusals = yield* Cache.make<string, Registered['token']>({
		capacity: 64,
		lookup: () => Effect.never,
		timeToLive: '15 minutes'
	})
	return {
		clearStartHold: Effect.fn('Activities.clearStartHold')(function* (device: Registered) {
			if (Option.isNone(device.starts)) return
			yield* Cache.invalidateWhen(refusals, device.starts.value, token => Equal.equals(device.token, token))
		}),
		isHeld: Effect.fnUntraced(function* (target: Starter) {
			return Option.exists(yield* Cache.getOption(refusals, target.bundle), token =>
				Equal.equals(target.device.token, token)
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
				DeadToken: dead =>
					Effect.andThen(
						devices.forget(target.device),
						PushError.make({cause: Option.some(dead), message: 'Apple rejected the Live Activity token.'})
					),
				Refused: Effect.fnUntraced(function* (refused) {
					yield* Cache.set(refusals, target.bundle, target.device.token)
					return yield* PushError.make({cause: Option.some(refused), message: 'Apple refused the Live Activity start.'})
				}),
				Retry: retry =>
					PushError.make({cause: Option.some(retry), message: 'Apple did not accept the Live Activity start.'}),
				// The flight's words are too long, which no token can fix, so the iPhone stays registered.
				TooLarge: tooLarge =>
					PushError.make({cause: Option.some(tooLarge), message: 'The Live Activity has too much text to start.'})
			})
	}
})

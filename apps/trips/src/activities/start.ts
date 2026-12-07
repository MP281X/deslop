import {DateTime, Effect, Equal, HashMap, Option, Ref, pipe} from 'effect'

import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import {PushError} from '#push/contract.ts'
import type {Device} from '#push/contract.ts'
import {Push} from '#push/server.ts'

// A refusal is reported without deleting the token. Give Apple time before creating another channel for that token.
export const startAnswers = Effect.gen(function* () {
	const push = yield* Push
	// Only the last start token per app can be refused, just as only one can register.
	const refusals = yield* Ref.make(HashMap.empty<string, {token: Device['token']; until: DateTime.Utc}>())
	return {
		clearStartHold: Effect.fn('Activities.clearStartHold')(function* (target: typeof Device.insert.Type) {
			if (target.kind !== 'start') return
			yield* Ref.update(
				refusals,
				HashMap.modifyAt(
					target.bundle,
					Option.filter(refusal => !Equal.equals(target.token, refusal.token))
				)
			)
		}),
		isHeld: Effect.fnUntraced(function* (target: Device) {
			const now = yield* DateTime.now
			return pipe(
				yield* Ref.get(refusals),
				HashMap.get(target.bundle),
				Option.exists(
					refusal => Equal.equals(target.token, refusal.token) && DateTime.isGreaterThan(refusal.until, now)
				)
			)
		}),
		settle: (answer: ApnsAnswer, target: Device) =>
			ApnsAnswer.match(answer, {
				Accepted: () => Effect.void,
				ChannelGone: gone =>
					PushError.make({
						cause: Option.some(gone),
						message: 'Apple does not know the channel of the Live Activity start.'
					}),
				DeadToken: dead =>
					Effect.andThen(
						push.forget(target),
						PushError.make({cause: Option.some(dead), message: 'Apple rejected the Live Activity token.'})
					),
				Refused: Effect.fnUntraced(function* (refused) {
					yield* Ref.update(
						refusals,
						HashMap.set(target.bundle, {
							token: target.token,
							until: DateTime.addDuration(yield* DateTime.now, '15 minutes')
						})
					)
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

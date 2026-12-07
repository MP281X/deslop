import {Context, Effect, Option, Stream} from 'effect'

import {Atom} from 'effect/reactivity'
import {Subscription} from 'effect/ui'

import {observePushTokens} from '@deslop/runtime/client/push'

import {DeployReads} from '#reads'

import type {ItemId} from '#inventory/contract.ts'
import {Message} from '#workspace/screen.ts'

export class NotificationPhone extends Context.Service<
	NotificationPhone,
	{taps: Stream.Stream<ItemId>; tokens: Stream.Stream<{value: string}>}
>()('@deslop/deploy/push/screen/NotificationPhone') {}

export const serviceNotifications = Subscription.make(
	'Deploy/Notifications',
	Stream.unwrap(
		Effect.gen(function* () {
			const phone = Option.getOrUndefined(yield* Effect.serviceOption(NotificationPhone))
			if (phone === undefined) return Stream.empty
			const reads = yield* DeployReads
			return Stream.merge(
				Atom.toStream(reads.signedInAtom).pipe(
					Stream.changes,
					Stream.switchMap(
						Option.match({
							onNone: () => Stream.empty,
							onSome: generation =>
								observePushTokens(phone.tokens, Stream.empty, token => reads.registerToken(token, generation))
						})
					),
					Stream.drain
				),
				Stream.map(phone.taps, id => Message.Select({id, native: false}))
			)
		})
	)
)

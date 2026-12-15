import {Context, Effect, Option, Predicate, Stream} from 'effect'

import {Subscription} from 'effect/ui'

import {observeSignedInTokens} from '@deslop/runtime/client/push'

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
			if (Predicate.isUndefined(phone)) return Stream.empty
			const reads = yield* DeployReads
			return Stream.merge(
				observeSignedInTokens(reads.signedInAtom, reads.inventory, phone.tokens, (token, _event, generation) =>
					reads.registerToken(token, generation)
				),
				Stream.map(phone.taps, id => Message.Select({id}))
			)
		})
	)
)

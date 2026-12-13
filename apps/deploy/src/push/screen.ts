import {Context, Effect, Option, Predicate, Stream} from 'effect'

import {Command, Subscription} from 'effect/ui'

import {observeSignedInTokens} from '@deslop/runtime/client/push'

import {DeployReads} from '#reads'

import type {ItemId} from '#inventory/contract.ts'
import {Message} from '#workspace/screen.ts'

export class NotificationPhone extends Context.Service<
	NotificationPhone,
	{
		canAsk: Stream.Stream<boolean>
		request: Effect.Effect<void>
		taps: Stream.Stream<ItemId>
		tokens: Stream.Stream<{value: string}>
	}
>()('@deslop/deploy/push/screen/NotificationPhone') {}

// The inventory subscription can register an already granted token. Only a tap may open the system prompt.
export const AskForAlerts = Command.make('Deploy/AskForAlerts', {args: {}}, () =>
	Effect.flatMap(
		Effect.serviceOption(NotificationPhone),
		Option.match({onNone: () => Effect.void, onSome: phone => phone.request})
	)
)

export const serviceNotifications = Subscription.make(
	'Deploy/Notifications',
	Stream.unwrap(
		Effect.gen(function* () {
			const phone = Option.getOrUndefined(yield* Effect.serviceOption(NotificationPhone))
			if (Predicate.isUndefined(phone)) return Stream.empty
			const reads = yield* DeployReads
			return observeSignedInTokens(reads.signedInAtom, reads.inventory, phone.tokens, (token, _event, generation) =>
				reads.registerToken(token, generation)
			).pipe(
				Stream.merge(Stream.map(phone.taps, id => Message.Select({id}))),
				Stream.merge(Stream.map(phone.canAsk, canAsk => Message.AlertsAvailable({canAsk})))
			)
		})
	)
)

import {Array, DateTime, Duration, Effect, Function, Option, Record, Schema, Struct, pipe} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {AppSpend, AiUsageRoute, AiUsageWindow, PersonSpend, UseSum} from './contract.ts'

import type {UsageRange} from '#usage/contract.ts'

// One slot of a route, as SQLite sums its calls. A stored name that no longer reads counts as unnamed, so one broken call never hides the others or its own cost.
export class SpendBucket extends Schema.Class<SpendBucket, {readonly brand: unique symbol}>('gateway/SpendBucket')({
	...AiUsageRoute.fields,
	app: AiUsageRoute.fields.app.pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none()))),
	at: Schema.Finite,
	costUncertain: Schema.BooleanFromBit,
	// Whose calls these are, in everyone's report alone.
	person: Schema.OptionFromNullOr(UserId).pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none()))),
	tokensUncertain: Schema.BooleanFromBit
}) {}

export function spendWindow(range: UsageRange, buckets: readonly SpendBucket[]) {
	const from = DateTime.toEpochMillis(range.from)
	const size = Duration.toMillis(range.size)
	const length = (DateTime.toEpochMillis(range.to) - from) / size
	return AiUsageWindow.make({
		apps: pipe(
			buckets,
			Array.groupBy(bucket => Option.getOrElse(bucket.app, Function.constant(''))),
			Record.values,
			Array.map(found => {
				const slots = Array.replicate(0, length)
				for (const bucket of found) {
					const slot = Math.floor((bucket.at - from) / size)
					slots[slot] = (slots[slot] ?? 0) + bucket.costUsd
				}
				return AppSpend.make({app: Array.headNonEmpty(found).app, slots})
			})
		),
		people: pipe(
			buckets,
			Array.flatMap(bucket => Option.toArray(Option.map(bucket.person, person => ({bucket, person})))),
			Array.groupBy(Struct.get('person')),
			Record.values,
			Array.map(found =>
				PersonSpend.make({
					...UseSum.combineAll(Array.map(found, Struct.get('bucket'))),
					person: Array.headNonEmpty(found).person
				})
			)
		),
		range,
		routes: pipe(
			buckets,
			Array.groupBy(bucket =>
				pipe(
					[bucket.app, bucket.provider, bucket.model],
					Array.map(Option.getOrElse(Function.constant(''))),
					Array.join('\n')
				)
			),
			Record.values,
			Array.map(found =>
				AiUsageRoute.make({
					...Struct.pick(Array.headNonEmpty(found), ['app', 'model', 'provider']),
					...UseSum.combineAll(found)
				})
			)
		)
	})
}

import {Array, DateTime, Duration, Effect, Function, Option, Record, Schema, Struct, pipe} from 'effect'

import {AiUsageRoute, AiUsageWindow, UseSum} from './contract.ts'

import type {UsageRange} from '#usage/contract.ts'

// One slot of a route, as SQLite sums its calls. A stored name that no longer reads counts as unnamed, so one broken call never hides the others or its own cost.
export class SpendBucket extends Schema.Class<SpendBucket, {readonly brand: unique symbol}>('gateway/SpendBucket')({
	...AiUsageRoute.fields,
	app: AiUsageRoute.fields.app.pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none()))),
	at: Schema.Finite,
	costUncertain: Schema.BooleanFromBit,
	tokensUncertain: Schema.BooleanFromBit
}) {}

export function spendWindow(range: UsageRange, buckets: readonly SpendBucket[]) {
	const from = DateTime.toEpochMillis(range.from)
	const size = Duration.toMillis(range.size)
	const slots = Array.replicate(0, (DateTime.toEpochMillis(range.to) - from) / size)
	for (const bucket of buckets) {
		const slot = Math.floor((bucket.at - from) / size)
		slots[slot] = (slots[slot] ?? 0) + bucket.costUsd
	}
	return AiUsageWindow.make({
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
		),
		slots
	})
}

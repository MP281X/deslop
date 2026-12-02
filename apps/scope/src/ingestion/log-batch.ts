import type {DateTime} from 'effect'
import {Array, Effect, Function, HashMap, Option, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'

import {ExportedLog, Resource} from './contract.ts'
import type {Origin} from './contract.ts'
import {admittedSender, logOf, logTimeOf, senderOf, skewOf} from './otlp.ts'
import type {LogGroup} from './otlp.ts'

import {LogId} from '#telemetry/contract.ts'

export const logBatch = Effect.fnUntraced(function* (
	groups: readonly LogGroup[],
	origin: Origin,
	receivedAt: DateTime.Utc,
	digest: typeof Digest.Digest.Service,
	utf8: TextEncoder
) {
	const items = yield* pipe(
		groups,
		Effect.forEach(
			Effect.fnUntraced(function* (group) {
				// All logs in the group share one sender, regardless of instrumentation scope.
				const sender = admittedSender(senderOf(group.resource), origin)
				const resource = yield* Effect.transposeOption(Option.map(group.resource, Schema.encodeEffect(Resource)))
				const skew = skewOf(
					Array.flatMap(group.records, record => Option.toArray(logTimeOf(record))),
					receivedAt
				)
				return Array.map(group.records, log => ({log, resource, sender, skew}))
			}),
			{concurrency: 1}
		),
		Effect.map(Array.flatten)
	)
	const admitted = Array.getSomes(Array.map(items, item => Option.map(item.sender, sender => ({...item, sender}))))

	return {
		logs: yield* Effect.forEach(
			// A record has no id of its own: its identity is what it carries and how many equal records came before it in its export, so a retried export matches and two equal lines both stay.
			Array.mapAccum(
				yield* Effect.forEach(
					admitted,
					Effect.fnUntraced(function* (item) {
						const log = yield* Schema.encodeEffect(ExportedLog)(item.log)
						// Retries must deduplicate even if the exporter changes how it writes absent fields.

						return {
							encoded: yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
								attributes: log.attributes ?? [],
								body: log.body ?? {},
								observedTimeUnixNano: log.observedTimeUnixNano ?? '',
								resource: Option.getOrElse(item.resource, () => ({})),
								severityNumber: log.severityNumber,
								severityText: log.severityText ?? '',
								spanId: log.spanId ?? '',
								timeUnixNano: log.timeUnixNano ?? '',
								traceId: log.traceId ?? ''
							}),
							item
						}
					}),
					{concurrency: 1}
				),
				HashMap.empty<string, number>(),
				(seen, entry) => {
					const occurrence = pipe(seen, HashMap.get(entry.encoded), Option.getOrElse(Function.constant(0)))
					return [HashMap.set(seen, entry.encoded, occurrence + 1), {...entry, occurrence}] as const
				}
			)[1],
			Effect.fnUntraced(function* (entry) {
				// The digest's first 53 bits, read as one integer exact in a number.
				const bytes = yield* digest.digest(Digest.sha256, utf8.encode(`${entry.occurrence}:${entry.encoded}`))
				return logOf(
					entry.item.sender,
					entry.item.log,
					LogId.make(Array.reduce(bytes.subarray(1, 7), (bytes[0] ?? 0) % 32, (value, byte) => value * 256 + byte)),
					receivedAt,
					entry.item.skew
				)
			}),
			{concurrency: 1}
		),
		rejected: items.length - admitted.length
	}
})

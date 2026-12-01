import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	HashMap,
	Layer,
	Option,
	Record,
	Ref,
	Schedule,
	Schema,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {ExportedLog, MalformedExportError, Resource} from './contract.ts'
import type {IngestionAnswer, LogsRequest, Origin, RejectedExport, Rejection, TracesRequest} from './contract.ts'
import {admittedSender, logGroups, logOf, logTimeOf, senderOf, skewOf, spansOf} from './otlp.ts'
import type {LogGroup} from './otlp.ts'
import {ingestionStore} from './storage.ts'

import {LogId, appName, sideOf} from '#telemetry/contract.ts'
import type {Span, SpanLink} from '#telemetry/contract.ts'
import {Telemetry, asTelemetryError, traceKey} from '#telemetry/server.ts'

export class Ingestion extends Context.Service<Ingestion>()('@deslop/scope/ingestion/server/Ingestion', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const digest = yield* Digest.Digest
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const utf8 = new TextEncoder()
		const rejections = yield* Ref.make(Record.empty<string, Rejection>())

		const store = ingestionStore(sql)

		// Live SQLite pages include rows, indexes and search; freed pages are reused, not counted as retained data.
		const boundSize = Effect.gen(function* () {
			const state = {size: yield* store.retainedSize()}
			// A disk guard, not the retention rule: thirty days at November's rate (about 110 MB a day) fit under 4 GiB, so the oldest traces go first only when a flood would fill the disk.
			while (state.size.bytes > 4 * 1024 * 1024 * 1024 && state.size.traces) {
				yield* store.deleteTraces(Option.none())
				// FTS deletion markers must be merged before measuring the retained search pages again.
				yield* sql`INSERT INTO span_search (span_search) VALUES ('optimize')`
				yield* sql`INSERT INTO log_search (log_search) VALUES ('optimize')`
				state.size = yield* store.retainedSize()
			}
		})

		// Thirty days of telemetry cover the longest time frame without keeping older runs in every query.
		const prune = pipe(
			DateTime.now,
			Effect.flatMap(now => store.deleteTraces(Option.some(DateTime.subtractDuration(now, Duration.days(30))))),
			Effect.andThen(boundSize),
			Reactivity.mutation(['telemetry']),
			sql.withTransaction,
			asTelemetryError,
			withReactivity,
			Effect.withSpan('Ingestion.prune')
		)

		yield* prune
		yield* pipe(
			prune,
			Effect.ignore({log: 'Error', message: 'Expired telemetry could not be deleted'}),
			Effect.schedule(Schedule.spaced(Duration.hours(1))),
			Effect.forkScoped
		)

		const ingestLogGroups = Effect.fn('Ingestion.ingestLogGroups')(
			function* (groups: readonly LogGroup[], origin: Origin) {
				const receivedAt = yield* DateTime.now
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
				const admitted = Array.getSomes(
					Array.map(items, item => Option.map(item.sender, sender => ({...item, sender})))
				)
				const logs = yield* pipe(
					admitted,
					Effect.forEach(
						Effect.fnUntraced(function* (item) {
							const log = yield* Schema.encodeEffect(ExportedLog)(item.log)
							// Retries must deduplicate even if the exporter changes how it writes absent fields.
							const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
								attributes: log.attributes ?? [],
								body: log.body ?? {},
								observedTimeUnixNano: log.observedTimeUnixNano ?? '',
								resource: Option.getOrElse(item.resource, () => ({})),
								severityNumber: log.severityNumber,
								severityText: log.severityText ?? '',
								spanId: log.spanId ?? '',
								timeUnixNano: log.timeUnixNano ?? '',
								traceId: log.traceId ?? ''
							})
							return {encoded, item}
						}),
						{concurrency: 1}
					),
					Effect.flatMap(entries =>
						Effect.forEach(
							// A record has no id of its own: its identity is what it carries and how many equal records came before it in its export, so a retried export matches and two equal lines both stay.
							Array.mapAccum(entries, HashMap.empty<string, number>(), (seen, entry) => {
								const occurrence = pipe(seen, HashMap.get(entry.encoded), Option.getOrElse(Function.constant(0)))
								return [HashMap.set(seen, entry.encoded, occurrence + 1), {...entry, occurrence}] as const
							})[1],
							Effect.fnUntraced(function* (entry) {
								// The digest's first 53 bits, read as one integer exact in a number.
								const bytes = yield* digest.digest(Digest.sha256, utf8.encode(`${entry.occurrence}:${entry.encoded}`))
								return logOf(
									entry.item.sender,
									entry.item.log,
									LogId.make(
										Array.reduce(bytes.subarray(1, 7), (bytes[0] ?? 0) % 32, (value, byte) => value * 256 + byte)
									),
									receivedAt,
									entry.item.skew
								)
							}),
							{concurrency: 1}
						)
					)
				)
				yield* sql.withTransaction(
					Effect.andThen(store.saveLogs({identified: origin !== 'anonymous', logs}), boundSize)
				)
				yield* Reactivity.invalidate([
					'telemetry',
					...pipe(Array.getSomes(Array.map(logs, log => log.traceId)), Array.dedupe, Array.map(traceKey))
				])
				// The records its origin may not write, which OTLP answers as rejected.
				return items.length - admitted.length
			},
			asTelemetryError,
			withReactivity
		)

		// Both senders commit the same rows and wake the same readers.
		const ingestSpans = Effect.fn('Ingestion.ingestSpans')(
			function* (
				rows: {readonly links: readonly SpanLink[]; readonly spans: readonly Span[]},
				origin: Origin,
				receivedAt: DateTime.Utc
			) {
				yield* store.saveExport({identified: origin !== 'anonymous', links: rows.links, receivedAt, spans: rows.spans})
				yield* boundSize
				// The traces it wrote and those it links into, whose readers now hold a new linked trace.
				yield* Reactivity.invalidate([
					'telemetry',
					...pipe(
						[...Array.map(rows.spans, span => span.traceId), ...Array.map(rows.links, link => link.linkedTraceId)],
						Array.dedupe,
						Array.map(traceKey)
					)
				])
			},
			sql.withTransaction,
			asTelemetryError,
			withReactivity
		)

		return {
			checkIngestion: Effect.fn('Ingestion.checkIngestion')(function* () {
				const rejected = Array.map(Record.values(yield* Ref.get(rejections)), rejection => ({
					...Struct.pick(rejection, ['count', 'credential', 'route', 'status']),
					lastAt: rejection.lastAt
				}))
				return {
					rejections: Option.liftPredicate(rejected, Array.isReadonlyArrayNonEmpty),
					services: Array.map(yield* store.listRuns(), run => {
						const side = sideOf(run.service, run.runtime)
						return {
							app: appName(run.service),
							entries: run.entries,
							lastEvent: run.lastEvent,
							release: run.version,
							runStarted: run.run,
							side
						}
					})
				} satisfies IngestionAnswer
			}, asTelemetryError),
			ingestLogGroups,
			ingestLogs: Effect.fn('Ingestion.ingestLogs')(function* (payload: LogsRequest, origin: Origin) {
				const batch = logGroups(payload)
				if (batch.malformed > 0 && Array.every(batch.groups, group => Array.isReadonlyArrayEmpty(group.records))) {
					return yield* MalformedExportError.make({})
				}
				return {malformed: batch.malformed, reserved: yield* ingestLogGroups(batch.groups, origin)}
			}),
			ingestSpans,
			ingestTraces: Effect.fn('Ingestion.ingestTraces')(function* (payload: TracesRequest, origin: Origin) {
				const receivedAt = yield* DateTime.now
				const rows = spansOf(payload, origin, receivedAt)
				if (rows.rejected.malformed > 0 && rows.rejected.reserved === 0 && Array.isReadonlyArrayEmpty(rows.spans)) {
					return yield* MalformedExportError.make({})
				}
				yield* ingestSpans(rows, origin, receivedAt)
				return rows.rejected
			}),
			reject: Effect.fn('Ingestion.reject')(function* (input: RejectedExport) {
				const now = yield* DateTime.now
				const key = `${input.route}:${input.status}:${input.credential}`
				yield* Ref.update(rejections, current =>
					Record.set(current, key, {...input, count: (current[key]?.count ?? 0) + 1, lastAt: now})
				)
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Telemetry.migrations)
}

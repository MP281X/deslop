import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Layer,
	MutableHashMap,
	Number,
	Option,
	Ref,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import type {AppName} from '@deslop/runtime/shared/activity'

import {IngestionAnswer, IngestionRejection, IngestionService, MalformedExportError, Rejection} from './contract.ts'
import type {LogsRequest, MetricsRequest, Origin, TracesRequest, RejectedExport} from './contract.ts'
import {logBatch} from './log-batch.ts'
import {metricsOf, storedMetrics} from './metric-parsing.ts'
import type {ParsedMetric} from './metric-parsing.ts'
import {logGroups, spansOf} from './otlp.ts'
import type {LogGroup} from './otlp.ts'
import {ingestionStore} from './storage.ts'

import {appName, sideOf} from '#telemetry/contract.ts'
import type {Span, SpanLink, TraceId} from '#telemetry/contract.ts'
import {traceKey} from '#telemetry/diagnostics.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// Scope's live pages stay under 4 GiB: past it the oldest metrics, then the oldest traces, go first.
const RETAINED_BYTES = 4 * 1024 ** 3
// Between two batches of a clean-up, which leaves most of the time to everyone else.
const PAUSE = Duration.millis(20)

function publish(change: {changed: boolean; ids: readonly TraceId[]}) {
	if (!change.changed) return Effect.void
	return Reactivity.invalidate(['traces', ...Array.map(change.ids, traceKey)])
}

export class Ingestion extends Context.Service<Ingestion>()('@deslop/scope/ingestion/server/Ingestion', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const digest = yield* Digest.Digest
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const utf8 = new TextEncoder()
		const rejections = MutableHashMap.empty<RejectedExport, Rejection>()

		const store = ingestionStore(sql)

		// Until the first clean-up is through, the routine traces it is about to drop would push out metrics that should stay.
		const cleared = yield* Ref.make(false)
		// Live pages include rows, indexes and search. Enforce the disk guard in the export transaction before acknowledging.
		// Answers whether anything had to go before its time, which is news; what expires is not.
		const boundSize = Effect.gen(function* () {
			if (!(yield* Ref.get(cleared))) return false
			const state = {size: yield* store.retainedSize()}
			const evictsMetrics = state.size.bytes > RETAINED_BYTES && state.size.metrics
			while (state.size.bytes > RETAINED_BYTES && state.size.metrics) {
				yield* store.deleteMetrics(Option.none())
				state.size = yield* store.retainedSize()
			}
			if (evictsMetrics) yield* Reactivity.invalidate(['metrics'])
			if (state.size.bytes <= RETAINED_BYTES || !state.size.traces) return evictsMetrics
			// Give each FTS index one incremental merge budget per transaction, even if several batches must go.
			yield* sql`INSERT INTO span_search (span_search, rank) VALUES ('merge', 64)`
			yield* sql`INSERT INTO log_search (log_search, rank) VALUES ('merge', 64)`
			state.size = yield* store.retainedSize()
			while (state.size.bytes > RETAINED_BYTES && state.size.traces) {
				if (!(yield* store.dropSpans())) yield* publish(yield* store.deleteTraces(Option.none()))
				state.size = yield* store.retainedSize()
			}
			return true
		})

		// One step of a clean-up, and whether there was anything to do. The spans the last step left go before it chooses more, in one transaction: a trace that arrived in between could otherwise take the number of one whose spans are still there.
		const pruneBatch = Effect.fnUntraced(function* (now: DateTime.Utc) {
			if (yield* store.dropSpans()) return true
			const expired = DateTime.subtractDuration(now, Duration.days(30))
			const change = yield* store.deleteTraces(Option.some(expired))
			yield* publish(change)
			const metrics = yield* store.deleteMetrics(Option.some(expired))
			if (metrics) yield* Reactivity.invalidate(['metrics'])
			if (change.changed || metrics) return true
			// Successful passes and handshakes are most of what arrives and tell nothing once their day is over.
			const routine = yield* store.dropRoutine(DateTime.subtractDuration(now, Duration.days(1)))
			yield* publish(routine)
			return routine.judged > 0
		}, sql.withTransaction)
		// Thirty days of telemetry cover the longest time frame. A batch holds the event loop, so requests and exporters get it back after each.
		yield* everySoOften(
			'Ingestion.prune',
			{every: '1 hour', failed: 'Expired telemetry could not be deleted'},
			Effect.gen(function* () {
				const now = yield* DateTime.now
				while (yield* pruneBatch(now)) yield* Effect.sleep(PAUSE)
			}).pipe(
				Effect.ensuring(Ref.set(cleared, true)),
				Effect.andThen(sql.withTransaction(boundSize)),
				asTelemetryError,
				withReactivity
			)
		)

		const ingestLogGroups = Effect.fn('Ingestion.ingestLogGroups')(
			function* (groups: readonly LogGroup[], origin: Origin) {
				const receivedAt = yield* DateTime.now
				const batch = yield* logBatch(groups, receivedAt, digest, utf8)
				yield* sql.withTransaction(
					Effect.gen(function* () {
						yield* publish(yield* store.saveLogs({identified: origin !== 'anonymous', logs: batch.logs}))
						yield* boundSize
					})
				)
			},
			asTelemetryError,
			withReactivity
		)

		const ingestSpans = Effect.fn('Ingestion.ingestSpans')(
			function* (
				rows: {readonly links: readonly SpanLink[]; readonly spans: readonly Span[]},
				origin: Origin,
				receivedAt: DateTime.Utc
			) {
				yield* publish(
					yield* store.saveExport({
						identified: origin !== 'anonymous',
						links: rows.links,
						receivedAt,
						spans: rows.spans
					})
				)
				yield* boundSize
			},
			sql.withTransaction,
			asTelemetryError,
			withReactivity
		)

		const ingestMetrics = Effect.fnUntraced(
			function* (parsed: readonly ParsedMetric[], origin: Origin) {
				yield* sql.withTransaction(
					Effect.gen(function* () {
						if (
							(yield* store.saveMetrics({identified: origin !== 'anonymous', metrics: storedMetrics(parsed)})).changed
						) {
							yield* Reactivity.invalidate(['metrics'])
						}
						yield* boundSize
					})
				)
			},
			asTelemetryError,
			withReactivity
		)

		return {
			checkIngestion: Effect.fn('Ingestion.checkIngestion')(function* (app: Option.Option<AppName>) {
				const rejected = pipe(
					MutableHashMap.values(rejections),
					Array.fromIterable,
					Array.map(rejection =>
						IngestionRejection.make(Struct.pick(rejection, ['count', 'credential', 'lastAt', 'route', 'status']))
					),
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
				)
				const services = Array.map(yield* store.listRuns(app), run =>
					IngestionService.make({
						app: appName(run.service),
						entries: run.entries,
						lastEvent: run.lastEvent,
						release: run.version,
						runStarted: run.run,
						side: sideOf(run.service, run.runtime)
					})
				)
				return IngestionAnswer.make({rejections: rejected, services})
			}, asTelemetryError),
			ingestLogGroups,
			ingestLogs: Effect.fn('Ingestion.ingestLogs')(function* (payload: LogsRequest, origin: Origin) {
				const batch = logGroups(payload)
				if (batch.malformed > 0 && Array.every(batch.groups, group => Array.isReadonlyArrayEmpty(group.records))) {
					return yield* MalformedExportError.make({})
				}
				yield* ingestLogGroups(batch.groups, origin)
				return {malformed: batch.malformed}
			}),
			ingestMetrics: Effect.fn('Ingestion.ingestMetrics')(function* (payload: MetricsRequest, origin: Origin) {
				const receivedAt = yield* DateTime.now
				const rows = metricsOf(payload, receivedAt)
				if (rows.rejected.malformed > 0 && Array.isReadonlyArrayEmpty(rows.metrics)) {
					return yield* MalformedExportError.make({})
				}
				yield* ingestMetrics(rows.metrics, origin)
				return rows.rejected
			}),
			ingestSpans,
			ingestTraces: Effect.fn('Ingestion.ingestTraces')(function* (payload: TracesRequest, origin: Origin) {
				const receivedAt = yield* DateTime.now
				const rows = spansOf(payload, receivedAt)
				if (rows.rejected.malformed > 0 && Array.isReadonlyArrayEmpty(rows.spans)) {
					return yield* MalformedExportError.make({})
				}
				yield* ingestSpans(rows, origin, receivedAt)
				return rows.rejected
			}),
			reject: Effect.fn('Ingestion.reject')(function* (input: RejectedExport) {
				const now = yield* DateTime.now
				MutableHashMap.modifyAt(rejections, input, previous =>
					Option.some(
						Rejection.make({
							...Struct.pick(input, ['credential', 'route', 'status']),
							count: Number.increment(Option.getOrUndefined(previous)?.count ?? 0),
							lastAt: now
						})
					)
				)
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Telemetry.migrations)
}

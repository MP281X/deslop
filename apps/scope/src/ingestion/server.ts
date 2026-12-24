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

import {SqlClient} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import type {AppName} from '@deslop/runtime/shared/activity'

import {IngestionAnswer, IngestionRejection, IngestionService, Rejection} from './contract.ts'
import type {LogsRequest, Origin, TracesRequest, RejectedExport} from './contract.ts'
import {logsOf, spansOf} from './otlp.ts'
import {ingestionStore} from './storage.ts'

import {appName, sideOf} from '#telemetry/contract.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// Scope's live pages stay under 4 GiB: past it the oldest traces go first.
const RETAINED_BYTES = 4 * 1024 ** 3
// Between two batches of a clean-up, which leaves most of the time to everyone else.
const PAUSE = Duration.millis(20)

export class Ingestion extends Context.Service<Ingestion>()('@deslop/scope/ingestion/server/Ingestion', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const rejections = MutableHashMap.empty<RejectedExport, Rejection>()

		const store = ingestionStore(sql)

		// Until the first clean-up is through, the routine traces it is about to drop would push out older ones that should stay.
		const cleared = yield* Ref.make(false)
		// Live pages include rows, indexes and search. Enforce the disk guard in the export transaction before acknowledging.
		// Answers whether anything had to go before its time, which is news; what expires is not.
		const boundSize = Effect.gen(function* () {
			if (!(yield* Ref.get(cleared))) return false
			const state = {size: yield* store.retainedSize()}
			if (state.size.bytes <= RETAINED_BYTES || !state.size.traces) return false
			// Give each FTS index one incremental merge budget per transaction, even if several batches must go.
			yield* sql`INSERT INTO span_search (span_search, rank) VALUES ('merge', 64)`
			yield* sql`INSERT INTO log_search (log_search, rank) VALUES ('merge', 64)`
			state.size = yield* store.retainedSize()
			while (state.size.bytes > RETAINED_BYTES && state.size.traces) {
				if (!(yield* store.dropSpans())) yield* store.deleteTraces(Option.none())
				state.size = yield* store.retainedSize()
			}
			return true
		})

		// One step of a clean-up, and whether there was anything to do. The spans the last step left go before it chooses more, in one transaction: a trace that arrived in between could otherwise take the number of one whose spans are still there.
		const pruneBatch = Effect.fnUntraced(function* (now: DateTime.Utc) {
			if (yield* store.dropSpans()) return true
			if (yield* store.deleteTraces(Option.some(DateTime.subtractDuration(now, Duration.days(30))))) return true
			// Successful passes and handshakes are most of what arrives and tell nothing once their day is over.
			return yield* store.dropRoutine(DateTime.subtractDuration(now, Duration.days(1)))
		}, sql.withTransaction)
		// Thirty days of telemetry cover the longest time frame. A batch holds the event loop, so requests and exporters get it back after each.
		yield* everySoOften(
			'Ingestion.prune',
			{every: '1 hour', failed: 'Expired telemetry could not be deleted'},
			Effect.gen(function* () {
				const now = yield* DateTime.now
				while (yield* pruneBatch(now)) yield* Effect.sleep(PAUSE)
			}).pipe(Effect.ensuring(Ref.set(cleared, true)), Effect.andThen(sql.withTransaction(boundSize)), asTelemetryError)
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
			ingestLogs: Effect.fn('Ingestion.ingestLogs')(
				function* (payload: LogsRequest) {
					yield* store.saveLogs({logs: logsOf(payload, yield* DateTime.now)})
					yield* boundSize
				},
				sql.withTransaction,
				asTelemetryError
			),
			ingestTraces: Effect.fn('Ingestion.ingestTraces')(
				function* (payload: TracesRequest, origin: Origin) {
					const receivedAt = yield* DateTime.now
					yield* store.saveExport({identified: origin !== 'anonymous', receivedAt, ...spansOf(payload, receivedAt)})
					yield* boundSize
				},
				sql.withTransaction,
				asTelemetryError
			),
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

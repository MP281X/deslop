import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Layer,
	Option,
	Predicate,
	Struct,
	SynchronizedRef
} from 'effect'

import {SqlClient} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'

import {Origin} from './contract.ts'
import type {LogsWire, TracesWire} from './contract.ts'
import {logsOf, spansOf} from './otlp.ts'
import {sample} from './sampling.ts'
import type {Step, Trace} from './sampling.ts'
import {encodeIds, ingestionStore} from './storage.ts'

import type {Watched} from '#telemetry/incidents.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// Scope's live pages stay under 4 GiB: past it the oldest traces go first, and before any those only strangers wrote to, so no flood of theirs costs history.
const RETAINED_BYTES = 4 * 1024 ** 3
// The longest time frame a tool can ask about.
const KEPT = Duration.days(30)
// Between two batches of a clean-up, which leaves most of the time to everyone else.
const PAUSE = Duration.millis(20)

export class Ingestion extends Context.Service<Ingestion>()('@deslop/scope/ingestion/server/Ingestion', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const store = ingestionStore(sql)
		const telemetry = yield* Telemetry
		const window = yield* SynchronizedRef.make<readonly Trace[]>([])

		// Live pages include rows, indexes and search. Enforce the disk guard in the export transaction before acknowledging.
		// Answers whether anything had to go before its time, which is news; what expires is not.
		const boundSize = Effect.gen(function* () {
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
			return yield* store.deleteTraces(Option.some(DateTime.subtractDuration(now, KEPT)))
		}, sql.withTransaction)
		// Thirty days of telemetry cover the longest time frame. A batch holds the event loop, so requests and exporters get it back after each. Never while the app starts, when the screen waits for its first read.
		yield* everySoOften(
			'Ingestion.prune',
			{every: '1 hour', failed: 'Expired telemetry could not be deleted'},
			Effect.gen(function* () {
				const now = yield* DateTime.now
				while (yield* pruneBatch(now)) yield* Effect.sleep(PAUSE)
				yield* telemetry.forget(DateTime.subtractDuration(now, KEPT))
				const page = {last: yield* store.sweep(0)}
				while (Option.isSome(page.last)) {
					yield* Effect.sleep(PAUSE)
					page.last = yield* store.sweep(page.last.value)
				}
			}).pipe(Effect.andThen(sql.withTransaction(boundSize)), asTelemetryError)
		).pipe(Effect.delay('30 seconds'), Effect.forkScoped)

		// How it came out.
		const save = Effect.fnUntraced(function* (saved: readonly Step[], watched: Watched, receivedAt: DateTime.Utc) {
			const groups = Array.groupBy(saved, Struct.get('origin'))
			const seen = {failed: false, passed: false}
			for (const origin of Origin.literals) {
				const group = groups[origin]
				if (Predicate.isNotUndefined(group)) {
					const changed = yield* store.saveExport({
						identified: origin !== 'anonymous',
						links: Array.flatMap(group, Struct.get('links')),
						receivedAt,
						spans: Array.map(group, Struct.get('span'))
					})
					const ids = yield* encodeIds(Array.dedupe(Array.map(changed, Struct.get('trace'))))
					const judged = yield* telemetry.judge(ids, watched.steps)
					seen.failed ||= judged.failed
					seen.passed ||= judged.passed
				}
			}
			yield* boundSize
			return seen
		}, sql.withTransaction)

		const accept = Effect.fnUntraced(function* (
			previous: readonly Trace[],
			records: ReturnType<typeof spansOf>,
			origin: Origin,
			receivedAt: DateTime.Utc
		) {
			const stored = yield* store.kept(Array.dedupe(Array.map(records, record => record.span.traceId)))
			const watched = yield* telemetry.watched
			const result = sample(previous, records, origin, {
				stored: HashSet.fromIterable(Array.map(stored, Struct.get('id'))),
				watched: watched.routes
			})
			if (Array.isReadonlyArrayNonEmpty(result.saved)) {
				const seen = yield* save(result.saved, watched, receivedAt)
				if (seen.failed) yield* telemetry.failing
				else if (seen.passed) yield* telemetry.passing
			}
			return result.next
		})

		return {
			ingestLogs: Effect.fn('Ingestion.ingestLogs')(
				function* (payload: LogsWire, origin: Origin) {
					const receivedAt = yield* DateTime.now
					yield* store.saveLogs({identified: origin !== 'anonymous', logs: logsOf(payload, receivedAt), receivedAt})
					yield* boundSize
				},
				sql.withTransaction,
				asTelemetryError
			),
			ingestTraces: Effect.fn('Ingestion.ingestTraces')(function* (payload: TracesWire, origin: Origin) {
				const receivedAt = yield* DateTime.now
				const records = spansOf(payload, receivedAt)
				yield* SynchronizedRef.updateEffect(window, previous => accept(previous, records, origin, receivedAt))
			}, asTelemetryError)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

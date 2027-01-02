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
import {rescue, sample} from './sampling.ts'
import type {Step, Trace} from './sampling.ts'
import {encodeIds, ingestionStore} from './storage.ts'

import {TelemetryError} from '#telemetry/contract.ts'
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

		// Whether anything could go. What strangers send only takes room from strangers.
		const makeRoom = Effect.fnUntraced(function* (origin: Origin) {
			if (yield* store.dropSpans()) return true
			if (yield* store.deleteTraces({cutoff: Option.none(), strange: true})) return true
			return origin === 'identified' && (yield* store.deleteTraces({cutoff: Option.none(), strange: false}))
		})
		// Live pages include rows, indexes and search. Enforce the disk guard in the export transaction before acknowledging.
		// Answers whether anything had to go before its time, which is news; what expires is not. A stranger who finds no room is turned away.
		const boundSize = Effect.fnUntraced(function* (origin: Origin) {
			const state = {size: yield* store.retainedSize()}
			if (state.size.bytes <= RETAINED_BYTES || !state.size.traces) return false
			// Give each FTS index one incremental merge budget per transaction, even if several batches must go.
			yield* sql`INSERT INTO span_search (span_search, rank) VALUES ('merge', 64)`
			yield* sql`INSERT INTO log_search (log_search, rank) VALUES ('merge', 64)`
			state.size = yield* store.retainedSize()
			while (state.size.bytes > RETAINED_BYTES) {
				if (!(yield* makeRoom(origin))) break
				state.size = yield* store.retainedSize()
			}
			if (origin === 'anonymous' && state.size.bytes > RETAINED_BYTES) {
				return yield* TelemetryError.make({message: 'There is no room left for what strangers send'})
			}
			return true
		})

		// One step of a clean-up, and whether there was anything to do. The spans the last step left go before it chooses more, in one transaction: a trace that arrived in between could otherwise take the number of one whose spans are still there.
		const pruneBatch = Effect.fnUntraced(function* (now: DateTime.Utc) {
			if (yield* store.dropSpans()) return true
			return yield* store.deleteTraces({cutoff: Option.some(DateTime.subtractDuration(now, KEPT)), strange: false})
		}, sql.withTransaction)
		// Thirty days of telemetry cover the longest time frame. A batch holds the event loop, so requests and exporters get it back after each. Never while the app starts, when the screen waits for its first read.
		yield* everySoOften(
			'Ingestion.prune',
			{every: '1 hour', failed: 'Expired telemetry could not be deleted'},
			Effect.gen(function* () {
				const now = yield* DateTime.now
				while (yield* pruneBatch(now)) yield* Effect.sleep(PAUSE)
				yield* telemetry.forget(DateTime.subtractDuration(now, KEPT))
				// A negative budget starts a merge across levels. Continue in small transactions until FTS
				// only writes the command itself, giving exporters a turn between chunks.
				// Even continuous arrivals cannot keep this round open forever.
				for (const step of Array.range(1, 128)) {
					if (!(yield* store.mergeLogs(step === 1 ? -8 : 8))) break
					yield* Effect.sleep(PAUSE)
				}
				const page = {last: yield* store.sweep(0)}
				while (Option.isSome(page.last)) {
					yield* Effect.sleep(PAUSE)
					page.last = yield* store.sweep(page.last.value)
				}
			}).pipe(Effect.andThen(sql.withTransaction(boundSize('identified'))), asTelemetryError)
		).pipe(Effect.delay('30 seconds'), Effect.forkScoped)

		// How it came out.
		const save = Effect.fnUntraced(function* (
			saved: readonly Step[],
			sent: {readonly at: DateTime.Utc; readonly failing: Watched['failing']; readonly origin: Origin}
		) {
			const groups = Array.groupBy(saved, Struct.get('origin'))
			const seen: {moved: boolean; passed: readonly number[]} = {moved: false, passed: []}
			for (const origin of Origin.literals) {
				const group = groups[origin]
				const changed = yield* Predicate.isUndefined(group)
					? Effect.succeed([])
					: store.saveExport({
							identified: origin !== 'anonymous',
							links: Array.flatMap(group, Struct.get('links')),
							receivedAt: sent.at,
							spans: Array.map(group, Struct.get('span'))
						})
				// A stranger's word changes nothing about how a run of ours went.
				if (origin === 'identified' && Array.isReadonlyArrayNonEmpty(changed)) {
					const ids = yield* encodeIds(Array.dedupe(Array.map(changed, Struct.get('trace'))))
					const judged = yield* telemetry.judge(ids, sent.failing)
					seen.moved = judged.moved
					seen.passed = judged.passed
				}
			}
			yield* boundSize(sent.origin)
			return seen
		}, sql.withTransaction)

		const accept = Effect.fnUntraced(function* (
			previous: readonly Trace[],
			records: ReturnType<typeof spansOf>,
			origin: Origin,
			receivedAt: DateTime.Utc
		) {
			const stored = yield* store.kept(Array.dedupe(Array.map(records, record => record.span.traceId)))
			const before = yield* telemetry.watched
			// Said before any of it is dropped: that a newer release runs at all says what failed may be fixed.
			const released =
				origin === 'identified' && (yield* telemetry.hear(Array.map(records, Struct.get('span')), before.failing))
			const watched = yield* released ? telemetry.watchAnew : Effect.succeed(before)
			const result = sample(previous, records, origin, {
				stored: HashSet.fromIterable(Array.map(stored, Struct.get('id'))),
				watched: watched.routes
			})
			const sent = {at: receivedAt, failing: watched.failing, origin}
			const work = {held: result.next, news: released, saved: result.saved}
			// What moves an incident can make quiet runs still held count, and those can move it again.
			while (Array.isReadonlyArrayNonEmpty(work.saved)) {
				const seen = yield* save(work.saved, sent)
				work.news ||= seen.moved || Array.isReadonlyArrayNonEmpty(Array.intersection(seen.passed, watched.steps))
				if (!seen.moved) break
				const found = rescue(work.held, (yield* telemetry.watchAnew).routes)
				work.held = found.next
				work.saved = found.saved
			}
			if (work.news) yield* telemetry.tell
			return work.held
		})

		return {
			ingestLogs: Effect.fn('Ingestion.ingestLogs')(
				function* (payload: LogsWire, origin: Origin) {
					const receivedAt = yield* DateTime.now
					yield* store.saveLogs({identified: origin !== 'anonymous', logs: logsOf(payload, receivedAt), receivedAt})
					yield* boundSize(origin)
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

import {
	Array,
	Effect,
	Function,
	Option,
	Order,
	RcMap,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'

import {
	Attributes,
	DiagnosticLog,
	DiagnosticRead,
	Log,
	LogCursor,
	MISSING,
	SpanId,
	SpanLocator,
	SpanMetadata,
	StoredSpanLink,
	TelemetryError,
	TraceId,
	TraceIds,
	TraceRead,
	TraceTree
} from './contract.ts'
import type {DiagnosticQuery, LogPage} from './contract.ts'
import {traceTree} from './tree.ts'

export const UNAVAILABLE = 'The telemetry storage could not be read or written.'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly telemetry: never
		readonly [trace: `trace:${string}`]: never
	}
}

export function traceKey(id: TraceId) {
	return `trace:${id}` as const
}

function normalizeId(id: TraceId) {
	return TraceId.make(String.toLowerCase(id))
}

function normalizeSpan(span: SpanLocator) {
	return {spanId: SpanId.make(String.toLowerCase(span.spanId)), traceId: normalizeId(span.traceId)}
}

export function diagnosticReads(sql: SqlClient.SqlClient) {
	return Effect.gen(function* () {
		// Ids are blobs in SQL and hex outside; `nullif` turns `hex(NULL)`'s '' back into an absence.
		const spanColumns = sql`
			lower(hex(traces.traceId)) AS traceId, lower(hex(spans.span)) AS spanId,
			nullif(lower(hex(spans.parent)), '') AS parentSpanId,
			resources.service, resources.runtime, resources.run, resources.version,
			spans.name, spans.start, spans.duration, CASE spans.status WHEN 1 THEN 'failed' WHEN 2 THEN 'denied' ELSE 'ok' END AS status, spans.error, spans.exception
		`
		const spanFrom = sql`
			FROM spans
			JOIN traces ON traces.id = spans.trace
			JOIN resources ON resources.id = spans.resource
		`
		const logFacts = sql`
			logs.id, nullif(lower(hex(traces.traceId)), '') AS traceId, nullif(lower(hex(logs.span)), '') AS spanId,
			logs.time, logs.severity, logs.message
		`
		const logColumns = sql`${logFacts}, logs.attributes, traces.receivedAt, resources.service, resources.runtime, resources.run, resources.version`
		const logFrom = sql`FROM logs JOIN traces ON traces.id = logs.trace JOIN resources ON resources.id = logs.resource`
		function traceIds(ids: string) {
			return sql`(SELECT unhex(value) FROM json_each(${ids}))`
		}

		const listSpanMetadata = SqlSchema.findAll({
			Request: TraceIds,
			Result: SpanMetadata,
			execute: ids => sql`SELECT ${spanColumns} ${spanFrom} WHERE traces.traceId IN ${traceIds(ids)}
				ORDER BY spans.start, spans.id`
		})
		const earliestLog = SqlSchema.findOne({
			Request: TraceIds,
			Result: Schema.Struct({at: Schema.OptionFromNullOr(Log.fields.time)}),
			execute: ids => sql`SELECT min(logs.time) AS at FROM logs
				WHERE logs.trace IN (SELECT id FROM traces WHERE traceId IN ${traceIds(ids)})`
		})
		const listLinks = SqlSchema.findAll({
			Request: TraceIds,
			Result: Schema.Struct({
				linkedSpanId: pipe(
					StoredSpanLink.fields.linkedSpan,
					Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
					Schema.decodeTo(SpanId)
				),
				linkedTraceId: pipe(
					StoredSpanLink.fields.linkedTrace,
					Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
					Schema.decodeTo(TraceId)
				),
				spanId: pipe(
					StoredSpanLink.fields.span,
					Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
					Schema.decodeTo(SpanId)
				),
				traceId: TraceId
			}),
			execute: ids => sql`
				SELECT
					lower(hex(traces.traceId)) AS traceId, span_links.span AS spanId,
					span_links.linkedTrace AS linkedTraceId, span_links.linkedSpan AS linkedSpanId
				FROM span_links JOIN traces ON traces.id = span_links.trace
				WHERE traces.traceId IN ${traceIds(ids)}
			`
		})
		// The trace and every trace a span link joins to it, either way, up to 64 traces, so one open trace never reads a whole chain of runs.
		const listLinkedTraces = SqlSchema.findAll({
			Request: TraceId,
			Result: Schema.Struct({id: TraceId}),
			execute: id => sql`
				WITH RECURSIVE linked (id) AS (
					SELECT traceId FROM traces WHERE traceId = unhex(${id})
					UNION
					SELECT span_links.linkedTrace FROM span_links
					JOIN traces ON traces.id = span_links.trace JOIN linked ON traces.traceId = linked.id
					UNION
					SELECT traces.traceId FROM span_links
					JOIN traces ON traces.id = span_links.trace JOIN linked ON span_links.linkedTrace = linked.id
					LIMIT 64
				)
				SELECT lower(hex(id)) AS id FROM linked
			`
		})

		function spanWhere(locator: typeof SpanLocator.Encoded) {
			return sql`traces.traceId = unhex(${locator.traceId}) AND spans.span = unhex(${locator.spanId})`
		}
		const hasSpan = SqlSchema.findOne({
			Request: SpanLocator,
			Result: Schema.Struct({found: Schema.BooleanFromBit}),
			execute: locator => sql`SELECT EXISTS (
				SELECT 1 FROM traces JOIN spans ON spans.trace = traces.id WHERE ${spanWhere(locator)}
			) AS found`
		})
		const spanAttributes = SqlSchema.findOneOption({
			Request: SpanLocator,
			Result: Schema.Struct({
				attributes: Schema.fromJsonString(Attributes),
				failed: Schema.BooleanFromBit,
				name: Schema.String,
				statement: Schema.OptionFromNullOr(Schema.String)
			}),
			execute: locator => sql`
				SELECT spans.attributes, spans.name, spans.status = 1 AS failed, statements.text AS statement
				FROM traces JOIN spans ON spans.trace = traces.id
				LEFT JOIN statements ON spans.statement = statements.id
				WHERE ${spanWhere(locator)}
			`
		})
		function orphanFilter(orphans: boolean) {
			if (!orphans) return sql``
			return sql`AND NOT EXISTS (SELECT 1 FROM spans WHERE spans.trace = logs.trace AND spans.span = logs.span)`
		}

		// Detail pages don't read attribute JSON from any log. search_logs separately exposes log attributes.
		const readLogRows = SqlSchema.findAll({
			Request: Schema.Struct({
				after: Schema.OptionFromNullOr(LogCursor),
				ids: TraceIds,
				limit: Schema.Int,
				orphans: Schema.Boolean,
				span: Schema.OptionFromNullOr(SpanLocator)
			}),
			Result: DiagnosticLog,
			execute: query => {
				const scope = Option.match(Option.fromNullOr(query.span), {
					onNone: () => sql`logs.trace IN (SELECT id FROM traces WHERE traceId IN ${traceIds(query.ids)})`,
					onSome: locator => sql`
						logs.trace = (SELECT id FROM traces WHERE traceId = unhex(${locator.traceId}))
						AND logs.span = unhex(${locator.spanId})`
				})
				return sql`
					SELECT ${logFacts} FROM logs JOIN traces ON traces.id = logs.trace
					WHERE ${scope}
					${Option.match(Option.fromNullOr(query.after), {
						onNone: () => sql``,
						onSome: after => sql`AND (logs.time, logs.id) > (${after.time}, ${after.id})`
					})}
					${orphanFilter(query.orphans)}
					ORDER BY logs.time, logs.id LIMIT ${query.limit + 1}
				`
			}
		})

		const summary = SqlSchema.findOne({
			Request: TraceIds,
			Result: Schema.Struct({
				durationMs: TraceTree.fields.durationMs,
				spans: Schema.Int,
				start: Schema.OptionFromNullOr(TraceTree.fields.start)
			}),
			execute: ids => sql`
				SELECT coalesce(max(spans.start + coalesce(spans.duration, 0)) - min(spans.start), 0) AS durationMs,
					count(*) AS spans, min(spans.start) AS start
				FROM spans WHERE spans.trace IN (SELECT id FROM traces WHERE traceId IN ${traceIds(ids)})
			`
		})
		const failureOf = SqlSchema.findOneOption({
			Request: TraceIds,
			Result: SpanLocator,
			execute: ids => sql`
				SELECT lower(hex(traces.traceId)) AS traceId, lower(hex(spans.span)) AS spanId
				FROM traces JOIN spans ON spans.trace = traces.id
				WHERE traces.traceId IN ${traceIds(ids)} AND spans.status = 1
				AND NOT EXISTS (
					SELECT 1 FROM spans AS child
					WHERE child.trace = spans.trace AND child.parent = spans.span AND child.status = 1
				)
				ORDER BY spans.start, spans.id LIMIT 1
			`
		})
		const linkedIds = Effect.fnUntraced(function* (traceId: TraceId) {
			return pipe(
				yield* listLinkedTraces(traceId),
				Array.map(row => row.id),
				Array.sort(Order.String)
			)
		})
		const timelineOf = Effect.fnUntraced(function* (id: TraceId, ids: readonly TraceId[]) {
			if (Array.isReadonlyArrayEmpty(ids)) return TraceRead.cases.Missing.make({})
			const spans = yield* listSpanMetadata(ids)
			if (Array.isReadonlyArrayNonEmpty(spans)) {
				return TraceRead.cases.Present.make({
					trace: traceTree(id, spans, Array.headNonEmpty(spans).start, yield* listLinks(ids))
				})
			}
			return Option.match((yield* earliestLog(ids)).at, {
				onNone: () => TraceRead.cases.Missing.make({}),
				onSome: start => TraceRead.cases.Present.make({trace: traceTree(id, [], start, [])})
			})
		})
		const attributesOf = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
			const locator = normalizeSpan(span)
			if (!Array.contains(ids, locator.traceId)) return Option.none()
			return Option.map(yield* spanAttributes(locator), row => ({
				attributes: Option.match(row.statement, {
					onNone: () => Record.remove(row.attributes, 'db.query.text'),
					onSome: text => Record.set(row.attributes, 'db.query.text', text)
				}),
				failed: row.failed,
				name: row.name
			}))
		})
		const logsOf = Effect.fnUntraced(function* (
			ids: readonly TraceId[],
			span: Option.Option<SpanLocator>,
			after: Option.Option<LogCursor>,
			limit: number,
			orphans: boolean
		) {
			const logs = yield* readLogRows({after, ids, limit, orphans, span: Option.map(span, normalizeSpan)})
			const page = Array.take(logs, limit)
			return {
				logs: page,
				next: pipe(
					Array.last(page),
					Option.filter(() => logs.length > limit),
					Option.map(Struct.pick(['time', 'id']))
				)
			} satisfies LogPage
		})

		// Watch the entry even when it is absent. Linked keys change only when the component does.
		function watchComponent<A, E>(id: TraceId, read: (ids: readonly TraceId[]) => Effect.Effect<A, E>) {
			return Stream.unwrap(
				Effect.map(SubscriptionRef.make<readonly TraceId[]>([id]), shown =>
					pipe(
						SubscriptionRef.changes(shown),
						Stream.changesWith(Schema.toEquivalence(Schema.Array(TraceId))),
						Stream.switchMap(ids => sql.reactive(Array.map(ids, traceKey), Effect.void)),
						liveRead(
							Effect.gen(function* () {
								const ids = yield* linkedIds(id)
								yield* SubscriptionRef.set(
									shown,
									Array.match(ids, {onEmpty: () => [id], onNonEmpty: Function.identity})
								)
								return yield* read(ids)
							})
						),
						Stream.mapError(cause => TelemetryError.make({cause, message: UNAVAILABLE}))
					)
				)
			)
		}
		const timelines = yield* RcMap.make({
			lookup: (id: TraceId) =>
				pipe(
					watchComponent(id, ids => timelineOf(id, ids)),
					Stream.changesWith(Schema.toEquivalence(TraceRead)),
					Stream.withSpan('Telemetry.watchTrace', {attributes: {id, 'rpc.stream': true}}),
					Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
				)
		})

		return {
			fragments: {logColumns, logFrom},
			hasSpan: Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
				const locator = normalizeSpan(span)
				if (!Array.contains(ids, locator.traceId)) return false
				return (yield* hasSpan(locator)).found
			}),
			readAttributes: attributesOf,
			readDiagnosticSummary: Effect.fnUntraced(function* (id: TraceId) {
				const entry = normalizeId(id)
				const ids = yield* linkedIds(entry)
				const facts = yield* summary(ids)
				const start = yield* Option.match(facts.start, {
					onNone: () => Effect.map(earliestLog(ids), row => row.at),
					onSome: value => Effect.succeedSome(value)
				})
				const at = yield* Option.match(start, {
					onNone: () => TelemetryError.make({message: MISSING}),
					onSome: Effect.succeed
				})
				return {at, durationMs: facts.durationMs, failure: yield* failureOf(ids), id: entry, ids, spans: facts.spans}
			}),
			readLogs: logsOf,
			readTimeline: Effect.fnUntraced(function* (id: TraceId) {
				const entry = normalizeId(id)
				const ids = yield* linkedIds(entry)
				const result = yield* timelineOf(entry, ids)
				if (TraceRead.isAnyOf(['Missing'])(result)) return yield* TelemetryError.make({message: MISSING})
				return {ids, tree: result.trace}
			}),
			watchDiagnostic: (query: DiagnosticQuery) =>
				Stream.changesWith(
					watchComponent(
						normalizeId(query.id),
						Effect.fnUntraced(function* (ids) {
							if (Array.isReadonlyArrayEmpty(ids)) return DiagnosticRead.cases.Missing.make({})
							const attributes = yield* Option.match(query.span, {
								onNone: () => Effect.succeed(Option.none<Attributes>()),
								onSome: span =>
									Effect.map(
										attributesOf(ids, span),
										Option.map(row => row.attributes)
									)
							})
							if (Option.isSome(query.span) && Option.isNone(attributes)) return DiagnosticRead.cases.Missing.make({})
							return DiagnosticRead.cases.Present.make({
								...(yield* logsOf(ids, query.span, query.after, 20, Option.isNone(query.span))),
								attributes
							})
						})
					),
					Schema.toEquivalence(DiagnosticRead)
				),
			watchTrace: (id: TraceId) => Stream.unwrap(RcMap.get(timelines, normalizeId(id)))
		}
	})
}

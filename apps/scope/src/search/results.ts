import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	String,
	pipe
} from 'effect'

import {McpServerName, McpToolName} from './contract.ts'
import type {
	CompactLog,
	ListOperationsParams,
	OperationCursor,
	OperationRow,
	OperationsAnswer,
	TraceRow,
	FoundTrace
} from './contract.ts'

import {appName, locatorOf, sideOf, spanKey} from '#telemetry/contract.ts'
import type {
	AppName,
	Attributes,
	CountedOperation,
	DiagnosticLog,
	LogLevel,
	Operation,
	OperationTrace,
	Overview,
	Runtime,
	SpanLocator,
	TraceTree
} from '#telemetry/contract.ts'
import {diagnosis} from '#telemetry/shared.ts'

export const LEVELS = {debug: 5, error: 17, info: 9, warn: 13}

export function levelOf(severity: number): LogLevel {
	if (severity >= 17) return 'error'
	if (severity >= 13) return 'warn'
	if (severity >= 9) return 'info'
	if (severity >= 5) return 'debug'
	return 'trace'
}

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string, options: {readonly failedSpan: boolean}) {
	const entries = pipe(
		Record.toEntries(attributes),
		Array.flatMap(entry => {
			const value = entry[1]
			if (Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) {
				return [[entry[0], value] as const]
			}
			return []
		}),
		Array.filter(entry => {
			const key = entry[0]
			const value = entry[1]
			if (
				Array.contains(
					// `url.full` already holds the path, query and host.
					['service.name', 'rpc.system.name', 'url.scheme', 'server.port', 'url.path', 'url.query', 'server.address'],
					key
				) ||
				String.startsWith(key, 'code.')
			) {
				return false
			}
			if (key === 'http.request.method' && String.startsWith(name, `${value}`)) return false
			if (key === 'client.address' && (value === '127.0.0.1' || value === '::1')) return false
			if (key === 'rpc.method' && value === name) return false
			if (key === 'user_agent.original' && !options.failedSpan) return false
			return value !== name
		})
	)
	return Option.liftPredicate(Record.fromEntries(entries), () => Array.isReadonlyArrayNonEmpty(entries))
}

// One phrase whose last word may be a prefix, so a word still being typed matches.
export function phrase(text: string) {
	return `"${String.replaceAll(text, '"', '""')}"*`
}

// Failing traces above the rest, then the newest: the largest is an operation's newest failure when it has one.
const newestFailureLast = pipe(
	Order.Boolean,
	Order.mapInput((trace: OperationTrace) => Option.isSome(trace.failure)),
	Order.combine(Order.mapInput(DateTime.Order, (trace: OperationTrace) => trace.start))
)

export function traceRow(row: FoundTrace) {
	const side = sideOf(row.service, row.runtime)
	const relay = Option.flatMap(row.relay, attributes => attributesFlat(attributes, 'Gateway.call', {failedSpan: false}))
	const error = diagnosis(row)
	return {
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, span =>
			Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		),
		id: row.id,
		ms: Duration.millis(Number.round(Duration.toMillis(row.duration), 1)),
		operation: row.name,
		server: pipe(
			relay,
			Option.flatMap(Record.get('mcp.server')),
			Option.filter(Predicate.isString),
			Option.map(name => McpServerName.make(name))
		),
		side,
		spans: row.spans,
		tool: pipe(
			relay,
			Option.flatMap(Record.get('mcp.tool')),
			Option.filter(Predicate.isString),
			Option.map(name => McpToolName.make(name))
		)
	} satisfies TraceRow
}

export function compactLog(log: DiagnosticLog) {
	return {
		at: log.time,
		level: levelOf(log.severity),
		message: log.message,
		span: Option.all({spanId: log.spanId, traceId: log.traceId})
	} satisfies CompactLog
}

type TreeSpan = TraceTree['spans'][number]

export function spanPage(tree: TraceTree, limit: number, offset: number, selected: Option.Option<SpanLocator>) {
	const byId = Record.fromIterableBy(tree.spans, spanKey)
	const ancestors = HashSet.fromIterable(
		Array.unfold({id: Option.map(tree.failure, spanKey), seen: HashSet.empty<string>()}, current =>
			pipe(
				current.id,
				Option.filter(id => !HashSet.has(current.seen, id)),
				Option.flatMap(id =>
					pipe(
						byId,
						Record.get(id),
						Option.map(found => [id, {id: Option.map(found.parent, spanKey), seen: HashSet.add(current.seen, id)}])
					)
				)
			)
		)
	)
	const candidates = pipe(
		tree.spans,
		Array.sort(Order.mapInput(Order.flip(Duration.Order), (span: TreeSpan) => span.durationMs)),
		Array.filter(span => !HashSet.has(ancestors, spanKey(span)))
	)
	const kept = HashSet.union(
		ancestors,
		HashSet.fromIterable(pipe(candidates, Array.drop(offset), Array.take(limit), Array.map(spanKey)))
	)
	const spans = pipe(
		tree.spans,
		Array.filter(span =>
			Option.match(selected, {
				onNone: () => HashSet.has(kept, spanKey(span)),
				onSome: locator => spanKey(span) === String.toLowerCase(spanKey(locator))
			})
		),
		Array.map(span => {
			const failedSpan = span.status === 'failed'
			return {
				app: appName(span.service),
				at: Duration.millis(Number.round(Duration.toMillis(span.offsetMs), 1)),
				denied: Option.liftPredicate(true, () => span.status === 'denied'),
				error: Option.filter(diagnosis(span), () => failedSpan),
				locator: locatorOf(span),
				ms: Duration.millis(Number.round(Duration.toMillis(span.durationMs), 1)),
				name: span.name,
				parent: span.parent,
				side: sideOf(span.service, span.runtime)
			}
		})
	)
	return {
		at: tree.start,
		failure: tree.failure,
		id: tree.id,
		ms: Duration.millis(Number.round(Duration.toMillis(tree.durationMs), 1)),
		nextOffset: Option.liftPredicate(offset + limit, next => Option.isNone(selected) && next < candidates.length),
		omitted: Option.liftPredicate(tree.spans.length - spans.length, count => count > 0),
		spans
	}
}

export function pageOf<A>(rows: readonly A[], limit: number) {
	const items = Array.take(rows, limit)
	return {items, last: Option.filter(Array.last(items), () => rows.length > limit)}
}

const operationOrder = pipe(
	Order.mapInput(Order.flip(Order.Boolean), (key: OperationCursor) => key.failed),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.app)),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.name)),
	Order.combine(Order.mapInput(Order.String, (key: OperationCursor) => key.side))
)

function operationPlace(app: AppName, operation: {failures: number; name: string; runtime: Runtime}) {
	return {
		app,
		failed: operation.failures > 0,
		name: operation.name,
		side: Option.getOrElse(sideOf(app, operation.runtime), Function.constant(''))
	} satisfies OperationCursor
}

export function pickOperations(input: ListOperationsParams) {
	return (groups: readonly CountedOperation[]) =>
		pageOf(
			pipe(
				groups,
				Array.filter(
					group => !Option.exists(input.cursor, cursor => operationOrder(operationPlace(group.app, group), cursor) <= 0)
				),
				Array.sort(Order.mapInput(operationOrder, (group: CountedOperation) => operationPlace(group.app, group)))
			),
			input.limit
		)
}

export function operationPage(overview: Overview, last: Option.Option<CountedOperation>) {
	return {
		apps: Array.flatMap(overview.apps, entry => {
			if (Array.isReadonlyArrayEmpty(entry.operations)) return []
			const operations = Array.sort(
				entry.operations,
				Order.mapInput(operationOrder, (row: Operation) => operationPlace(entry.name, row))
			)
			return [
				{
					app: entry.name,
					operations: Array.map(operations, operation => {
						// The newest failing trace an operation keeps, whose span and message the tools show; its kept traces hold its newest failures.
						const newest = Array.max(operation.traces, newestFailureLast)
						return {
							failedTraces: Option.liftPredicate(operation.failures, count => count > 0),
							failure: Option.map(newest.failure, failure => ({...failure, trace: newest.id})),
							name: operation.name,
							p50Ms: Duration.millis(Number.round(Duration.toMillis(operation.p50Ms), 1)),
							p95Ms: Duration.millis(Number.round(Duration.toMillis(operation.p95Ms), 1)),
							runs: operation.count,
							side: sideOf(entry.name, operation.runtime),
							slowest: Array.headNonEmpty(operation.traces).id
						} satisfies OperationRow
					})
				}
			]
		}),
		nextCursor: Option.map(last, row => operationPlace(row.app, row))
	} satisfies OperationsAnswer
}

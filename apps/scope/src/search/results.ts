import {Array, Duration, Function, Number, Option, Order, Predicate, Record, String, Struct, Tuple, pipe} from 'effect'

import {CompactLog, RouteCursor, RouteRow, RoutesAnswer, TraceRow} from './contract.ts'
import type {FoundTrace, ListRoutesParams} from './contract.ts'

import {SpanLocator, appName, sideOf} from '#telemetry/contract.ts'
import type {Attributes, CountedOperation, DiagnosticLog, TraceId} from '#telemetry/contract.ts'
import {diagnosticText, failureMessage, isPrivateAttribute, logLevelOf} from '#telemetry/shared.ts'

// One flat object of primitive attribute values, without keys that only repeat the span or carry no diagnosis.
export function attributesFlat(attributes: Attributes, name: string) {
	const entries = pipe(
		Record.toEntries(attributes),
		Array.flatMap(entry => {
			const value = entry[1]
			if (entry[0] === 'url.full' || isPrivateAttribute(entry[0])) {
				return []
			}
			if (Predicate.isString(value)) return [[entry[0], diagnosticText(value)] as const]
			if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
				return [[entry[0], value] as const]
			}
			return []
		}),
		Array.filter(entry => {
			const key = entry[0]
			const value = entry[1]
			if (
				Array.contains(
					// HTTP target details are supplied independently of the raw request URL.
					['service.name', 'rpc.system.name', 'url.scheme', 'server.port', 'url.path', 'server.address'],
					key
				) ||
				String.startsWith(key, 'code.')
			) {
				return false
			}
			if (key === 'http.request.method' && String.startsWith(name, `${value}`)) return false
			if (key === 'rpc.method' && value === name) return false
			return value !== name
		})
	)
	return Option.liftPredicate(Record.fromEntries(entries), () => Array.isReadonlyArrayNonEmpty(entries))
}

// One phrase whose last word may be a prefix, so a word still being typed matches.
export function phrase(text: string) {
	return `"${String.replaceAll(text, '"', '""')}"*`
}

export function traceRow(row: FoundTrace) {
	const side = sideOf(row.service, row.runtime)
	const error = Option.map(failureMessage(row), diagnosticText)
	return TraceRow.make({
		app: appName(row.service),
		at: row.start,
		failure: Option.map(row.broken, broken => {
			const span = diagnosticText(broken)
			return Option.match(error, {onNone: () => span, onSome: message => `${span}: ${message}`})
		}),
		id: row.id,
		ms: row.duration.pipe(Duration.toMillis, Number.round(1), Duration.millis),
		route: diagnosticText(row.name),
		side,
		spans: row.spans
	})
}

export function compactLog(log: DiagnosticLog) {
	const message = diagnosticText(log.message)
	return CompactLog.make({
		at: log.time,
		level: logLevelOf(log.severity),
		message,
		span: Option.map(Option.all({spanId: log.spanId, traceId: log.traceId}), SpanLocator.of)
	})
}

export function pageOf<A>(rows: readonly A[], limit: number) {
	const items = Array.take(rows, limit)
	return {items, last: Option.filter(Array.last(items), () => rows.length > limit)}
}

const routeOrder = pipe(
	Order.mapInput(Order.flip(Duration.Order), (key: RouteCursor) => key.totalMs),
	Order.combine(Order.mapInput(Order.String, (key: RouteCursor) => key.app)),
	Order.combine(Order.mapInput(Order.String, (key: RouteCursor) => key.name)),
	Order.combine(Order.mapInput(Order.String, (key: RouteCursor) => key.side))
)

function placeOf(route: CountedOperation) {
	return RouteCursor.make({
		...Struct.pick(route, ['app', 'name', 'totalMs']),
		side: Option.getOrElse(sideOf(route.app, route.runtime), Function.constant(''))
	})
}

export function pickRoutes(input: ListRoutesParams) {
	return (groups: readonly CountedOperation[]) =>
		pageOf(
			pipe(
				groups,
				Array.filter(
					group =>
						Option.getOrElse(input.app, () => group.app) === group.app &&
						Option.getOrElse(input.route, () => group.name) === group.name &&
						!Option.exists(input.cursor, cursor => routeOrder(placeOf(group), cursor) <= 0)
				),
				Array.sortWith(placeOf, routeOrder)
			),
			input.limit
		)
}

// A duration as the tools answer it, to a tenth of a millisecond.
export function tenth(duration: Duration.Duration) {
	return duration.pipe(Duration.toMillis, Number.round(1), Duration.millis)
}

// A page of routes as the tool answers it, in the page's order.
export function routePage(page: {
	readonly apps: readonly {
		readonly operations: readonly {
			readonly failure: RouteRow['failure']
			readonly operation: CountedOperation
			readonly slowest: TraceId
		}[]
	}[]
	readonly last: Option.Option<CountedOperation>
}) {
	return RoutesAnswer.make({
		nextCursor: Option.map(page.last, placeOf),
		routes: pipe(
			page.apps,
			Array.flatMap(Struct.get('operations')),
			Array.sortWith(row => placeOf(row.operation), routeOrder),
			Array.map(row =>
				RouteRow.make({
					app: row.operation.app,
					failedTraces: Option.liftPredicate(row.operation.failures, count => count > 0),
					failure: Option.map(row.failure, failure => ({...failure, error: Option.map(failure.error, diagnosticText)})),
					name: row.operation.name,
					p50Ms: tenth(row.operation.p50Ms),
					p95Ms: tenth(row.operation.p95Ms),
					runs: row.operation.count,
					side: sideOf(row.operation.app, row.operation.runtime),
					slowest: row.slowest,
					state: row.operation.state,
					totalMs: tenth(row.operation.totalMs),
					usualMs: Option.map(row.operation.usualMs, tenth)
				})
			)
		)
	})
}

// Offsets count UTF-16 units; a window that would split a character takes all of it, and the next window skips the half already given.
export function sliceWhole(text: string, offset: number, limit: number) {
	const startsInside = pipe(
		text,
		String.charCodeAt(offset),
		Option.exists(Number.between({maximum: 0xdf_ff, minimum: 0xdc_00}))
	)
	const endsInside = pipe(
		text,
		String.charCodeAt(Number.decrement(offset + limit)),
		Option.exists(Number.between({maximum: 0xdb_ff, minimum: 0xd8_00}))
	)
	return String.slice(text, offset + (startsInside ? 1 : 0), offset + limit + (endsInside ? 1 : 0))
}

// The leading rows whose text fits 64,000 characters, always at least one; past it, a page ends early and its continuation picks up the rest.
export function withinBudget<A>(rows: readonly A[], size: (row: A) => number) {
	const [, kept] = Array.mapAccum(rows, 0, (used, row, index) => {
		const total = used + size(row)
		return Tuple.make(
			total,
			Option.liftPredicate(row, () => index === 0 || total <= 64_000)
		)
	})
	return Array.getSomes(Array.takeWhile(kept, Option.isSome))
}

export function attributeWindow(
	attrs: Readonly<Record<string, string | number | boolean>>,
	input: {
		attribute: Option.Option<string>
		attributeCursor: Option.Option<string>
		textLimit: number
		textOffset: number
	}
) {
	const entries = pipe(
		attrs,
		Record.toEntries,
		Array.sortWith(entry => entry[0], Order.String),
		Array.filter(
			entry =>
				Option.match(input.attribute, {onNone: Function.constTrue, onSome: key => entry[0] === key}) &&
				Option.match(input.attributeCursor, {onNone: Function.constTrue, onSome: cursor => entry[0] > cursor})
		)
	)
	const page = Array.take(entries, 20)
	return {
		attributes: pipe(
			page,
			Array.map(entry => {
				if (Predicate.isString(entry[1])) {
					return Tuple.make(entry[0], sliceWhole(entry[1], input.textOffset, input.textLimit))
				}
				return entry
			}),
			Record.fromEntries
		),
		nextAttribute: pipe(
			page,
			Array.last,
			Option.filter(() => entries.length > page.length),
			Option.map(entry => entry[0])
		),
		nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, () =>
			Array.some(page, entry => Predicate.isString(entry[1]) && entry[1].length > input.textOffset + input.textLimit)
		)
	}
}

import {
	Array,
	DateTime,
	Duration,
	Function,
	Match,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Runtime} from '@deslop/runtime/shared/activity'

import {Nano} from './contract.ts'
import type {Attribute, ExportedLog, LogsRequest, Resource, TracesRequest} from './contract.ts'

import {Log, ReleaseVersion, ServiceName, Span, SpanLink, SpanLocator} from '#telemetry/contract.ts'
import type {Attributes, LogId} from '#telemetry/contract.ts'
import {publicText, wordsIn} from '#telemetry/shared.ts'

// How a connection breaks once open: not one that never opened, nor 4408, the clients' own code for a call never answered.
const DROPPED = /^Socket(?:CloseError(?!: 4408)|ReadError)/u

// OTLP's attribute list as one object, each primitive unwrapped; an array or map keeps the shape OTLP sent.
export function attributesOf(attributes: readonly Attribute[]) {
	return Record.fromIterableWith<Attribute, string, Schema.Json>(attributes, attribute => {
		// An OTLP attribute's one primitive value, unwrapped; an integer past what a number holds exactly stays the string OTLP sent.
		const integer = attribute.value['intValue']
		if (Predicate.isNumber(integer)) return Tuple.make(attribute.key, integer)
		if (Predicate.isString(integer)) {
			return Tuple.make(
				attribute.key,
				pipe(
					Number.parse(integer),
					Option.filter(parsed => Math.abs(parsed) <= Number.decrement(2 ** 53)),
					Option.getOrElse(() => integer)
				)
			)
		}
		const double = attribute.value['doubleValue']
		if (Predicate.isNumber(double)) return Tuple.make(attribute.key, double)
		const bool = attribute.value['boolValue']
		if (Predicate.isBoolean(bool)) return Tuple.make(attribute.key, bool)
		const string = attribute.value['stringValue']
		if (Predicate.isString(string)) return Tuple.make(attribute.key, string)
		return Tuple.make(attribute.key, attribute.value)
	})
}

function textOf(attributes: Attributes, key: string) {
	return pipe(attributes, Record.get(key), Option.filter(Predicate.isString))
}

// The stored encoding truncates epoch nanoseconds to microseconds, then represents them as fractional milliseconds.
export function instantOf(nanos: Duration.Duration) {
	return DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () =>
		Duration.toMillis(Duration.micros(Duration.toNanosUnsafe(nanos) / 1000n))
	)
}

// A clock that runs fast shifts its whole group of an export: when the group's newest time is more than ten minutes past its receipt, every time in it moves back by the excess, so the newest lands at receipt and every length and offset stays as sent. One absurd time moves its whole group into the past, where a time before 1970 is stored at 1970, and the spans and logs of one trace that arrive in different exports are shifted separately, so a log can land outside its span.
export function skewOf(times: readonly Duration.Duration[], receivedAt: DateTime.Utc) {
	const received = Duration.nanos(BigInt(DateTime.toEpochMillis(receivedAt)) * 1_000_000n)
	const newest = Array.reduce(times, Duration.zero, Duration.max)
	if (Duration.isGreaterThan(newest, Duration.sum(received, Duration.minutes(10)))) {
		return Duration.subtract(newest, received)
	}
	return Duration.zero
}

export function shifted(time: Duration.Duration, skew: Duration.Duration) {
	return pipe(time, Duration.subtract(skew), Duration.max(Duration.zero))
}

// Who sent a record: its service, the side it runs on, the run its process started and the release it built.
export function senderOf(resource: Option.Option<Resource>) {
	const attributes = pipe(
		resource,
		Option.flatMap(Struct.get('attributes')),
		Option.map(attributesOf),
		Option.getOrElse(() => ({}))
	)
	return {
		run: pipe(
			textOf(attributes, 'scope.run.started_unix_nano'),
			Option.flatMap(Schema.decodeOption(Nano)),
			Option.map(instantOf),
			Option.map(DateTime.startOf('millisecond'))
		),
		runtime: pipe(
			textOf(attributes, 'scope.runtime'),
			Option.filter(Schema.is(Runtime)),
			Option.getOrElse(Function.constant('unknown' as const))
		),
		service: ServiceName.make(
			pipe(
				textOf(attributes, 'service.name'),
				Option.filter(String.isNonEmpty),
				Option.getOrElse(Function.constant('unknown'))
			)
		),
		version: pipe(
			textOf(attributes, 'service.version'),
			Option.filter(String.isNonEmpty),
			Option.map(version => ReleaseVersion.make(version))
		)
	}
}

export function readRecords<A>(candidates: readonly Option.Option<A>[]) {
	const records = Array.getSomes(candidates)
	return {malformed: candidates.length - records.length, records}
}

// The rows an OTLP traces export stores: one per span, and one per link into another trace.
export function spansOf(payload: TracesRequest, receivedAt: DateTime.Utc) {
	const groups = pipe(
		payload.resourceSpans,
		Option.getOrElse(Array.empty),
		Array.map(group => ({
			// All spans in the group share one sender, regardless of instrumentation scope.
			sender: senderOf(group.resource),
			...pipe(
				group.scopeSpans,
				Option.getOrElse(Array.empty),
				Array.flatMap(scope => Option.getOrElse(scope.spans, Array.empty)),
				readRecords
			)
		})),
		Array.map(group => ({
			...group,
			skew: skewOf(
				Array.flatMap(group.records, span => [span.startTimeUnixNano, ...Option.toArray(span.endTimeUnixNano)]),
				receivedAt
			)
		}))
	)

	// One record for each span of one trace, however often an export names it: the last sent.
	const latest = pipe(
		groups,
		Array.flatMap(group =>
			Array.map(group.records, span => {
				// Which session asked is no one's to read later.
				const attributes = Record.remove(attributesOf(Option.getOrElse(span.attributes, Array.empty)), 'mcp.session.id')
				const name = Option.getOrElse(span.name, Function.constant(''))
				const method = textOf(attributes, 'http.request.method')
				const route = Option.getOrUndefined(Option.filter(textOf(attributes, 'http.route'), String.isNonEmpty))
				const exceptions = Option.match(span.events, {
					onNone: () => [],
					onSome: events =>
						pipe(
							events,
							Array.filter(event => event.name === 'exception'),
							Array.map(event => attributesOf(Option.getOrElse(event.attributes, Array.empty)))
						)
				})
				// A subscription whose connection dropped ended, as every one does; its error still says how.
				const dropped =
					attributes['rpc.stream'] === true &&
					Array.isReadonlyArrayNonEmpty(exceptions) &&
					Array.every(exceptions, exception =>
						Option.isSome(Option.flatMap(textOf(exception, 'exception.message'), String.match(DROPPED)))
					)
				const failed = !dropped && Option.exists(span.status, status => Option.contains(status.code, 2))
				// A span is denied when every exception event is an AuthError, or its HTTP response is 401 or 403.
				const failure =
					attributes['http.response.status_code'] === 401 ||
					attributes['http.response.status_code'] === 403 ||
					(Array.isReadonlyArrayNonEmpty(exceptions) &&
						Array.every(exceptions, exception => Option.contains(textOf(exception, 'exception.type'), 'AuthError')))
						? ('denied' as const)
						: ('failed' as const)
				return {
					links: pipe(
						span.links,
						Option.getOrElse(() => []),
						Array.flatMap(link =>
							link.traceId === span.traceId
								? []
								: [
										SpanLink.make({
											linkedSpanId: link.spanId,
											linkedTraceId: link.traceId,
											spanId: span.spanId,
											traceId: span.traceId
										})
									]
						)
					),
					// Every field comes from the decoded export, so the constructor skips checking it again.
					span: Span.make({
						...group.sender,
						attributes,
						// Subtract before rounding the start so short spans at modern epochs retain their duration.
						duration: Option.map(span.endTimeUnixNano, time =>
							pipe(
								Duration.subtract(time, span.startTimeUnixNano),
								Duration.max(Duration.zero),
								Duration.toMillis,
								Duration.millis
							)
						),
						error: pipe(
							span.status,
							Option.flatMap(Struct.get('message')),
							Option.filter(Predicate.isString),
							Option.filter(message => (failed || dropped) && String.isNonEmpty(message))
						),
						exception: pipe(
							Array.head(exceptions),
							Option.flatMap(exception => textOf(exception, 'exception.message')),
							Option.filter(String.isNonEmpty)
						),
						// Effect names an HTTP span by its method alone: its route, or a client's path, says which request it was; unrouted server hits, mostly scanners, share one name. A machine step is named for its source.
						name: pipe(
							Match.value(name),
							Match.when('Machine.invoke', () =>
								pipe(
									textOf(attributes, 'machine.invoke.source'),
									Option.filter(String.isNonEmpty),
									Option.match({onNone: () => name, onSome: source => `Machine.invoke ${source}`})
								)
							),
							Match.orElse(value => {
								if (String.isEmpty(value) || !Option.contains(method, value)) return value
								if (Predicate.isNotUndefined(route)) return `${value} ${route}`
								if (Option.contains(span.kind, 2)) return `${value} (no route)`
								return pipe(
									textOf(attributes, 'url.path'),
									Option.filter(String.isNonEmpty),
									Option.match({onNone: () => value, onSome: path => `${value} ${path}`})
								)
							}),
							// Nor does a name keep what an address or a private key in it carries.
							publicText
						),
						parentSpanId: span.parentSpanId,
						spanId: span.spanId,
						start: instantOf(shifted(span.startTimeUnixNano, group.skew)),
						status: failed ? failure : ('ok' as const),
						traceId: span.traceId
					})
				}
			})
		),
		items => Record.values(Record.fromIterableBy(items, item => SpanLocator.key(item.span)))
	)
	return {
		links: Array.flatMap(latest, Struct.get('links')),
		rejected: {malformed: Number.sumAll(Array.map(groups, Struct.get('malformed')))},
		spans: Array.map(latest, Struct.get('span'))
	}
}

export type LogGroup = {readonly records: readonly ExportedLog[]; readonly resource: Option.Option<Resource>}

export function logGroups(payload: LogsRequest) {
	const groups = pipe(
		payload.resourceLogs,
		Option.getOrElse(Array.empty),
		Array.map(group => ({
			...pipe(
				group.scopeLogs,
				Option.getOrElse(Array.empty),
				Array.flatMap(scope => Option.getOrElse(scope.logRecords, Array.empty)),
				readRecords
			),
			resource: group.resource
		}))
	)
	return {groups, malformed: Number.sumAll(Array.map(groups, Struct.get('malformed')))}
}

// When a log record says it happened: its event time, else when it was observed.
export function logTimeOf(log: ExportedLog) {
	return Option.orElse(log.timeUnixNano, Function.constant(log.observedTimeUnixNano))
}

// One log record of an OTLP logs export, under the identity its digest gave it; `skew` is its group's.
export function logOf(
	sender: ReturnType<typeof senderOf>,
	log: ExportedLog,
	id: LogId,
	receivedAt: DateTime.Utc,
	skew: Duration.Duration
) {
	// Every field comes from the decoded record, so the constructor skips checking it again.
	return Log.make({
		...sender,
		attributes: attributesOf(Option.getOrElse(log.attributes, Array.empty)),
		id,
		message: Option.match(log.body, {onNone: Function.constant(''), onSome: body => wordsIn(body)}),
		receivedAt,
		// A severity as OTLP's number; a record with only a text level maps onto the same scale.
		severity: Option.getOrElse(log.severityNumber, () => {
			const level = Option.map(log.severityText, String.toUpperCase)
			if (Option.exists(level, value => value === 'FATAL' || value === 'ERROR')) return 17
			if (Option.contains(level, 'WARN')) return 13
			if (Option.contains(level, 'INFO')) return 9
			if (Option.contains(level, 'DEBUG')) return 5
			return 0
		}),
		spanId: log.spanId,
		// A record without an event time happened when it was observed, else when its export arrived.
		time: Option.match(logTimeOf(log), {onNone: () => receivedAt, onSome: nanos => instantOf(shifted(nanos, skew))}),
		traceId: log.traceId
	})
}

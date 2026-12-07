import {Array, Formatter, Function, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Subscription} from 'effect/ui'

import type {RowData} from '@deslop/components/row'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, readState} from '@deslop/runtime/client/shell'
import {inZone, durationOf} from '@deslop/runtime/shared/format'

import {ScopeReadFailure, ScopeReads, encodeDiagnostic} from '#reads'

import {DiagnosticRead, LogCursor, TraceRead, appName, locatorOf, spanKey} from './contract.ts'
import type {Attributes, SpanLocator, TraceId, TraceSpan, TraceTree} from './contract.ts'

// The HTTP attributes a failed span's error line already reads, so its details do not repeat them.
const HTTP_ATTRIBUTES = [
	'http.request.method',
	'http.response.status_code',
	'server.address',
	'server.port',
	'url.full',
	'url.path',
	'url.scheme'
] as const

const STATUS: Record<string, string> = {
	400: 'Bad Request',
	401: 'Unauthorized',
	403: 'Forbidden',
	404: 'Not Found',
	407: 'Proxy Authentication Required',
	409: 'Conflict',
	422: 'Unprocessable Entity',
	429: 'Too Many Requests',
	500: 'Server Error',
	502: 'Bad Gateway',
	503: 'Unavailable',
	504: 'Gateway Timeout'
}

const DiagnosticResult = AsyncResult.Schema({error: ScopeReadFailure, success: DiagnosticRead})
export type LogScope = typeof LogScope.Type
export const LogScope = Schema.Literals(['span', 'trace'])

export type DiagnosticState = typeof DiagnosticState.Type
const DiagnosticState = Schema.Struct({
	history: Schema.Array(LogCursor),
	scope: Schema.String,
	value: Schema.OptionFromOptionalKey(Schema.Struct({key: Schema.String, result: DiagnosticResult}))
})

type DiagnosticStates = typeof DiagnosticStates.Type
export const DiagnosticStates = Schema.Struct({
	span: Schema.OptionFromOptionalKey(DiagnosticState),
	trace: Schema.OptionFromOptionalKey(DiagnosticState)
})

type DiagnosticUpdate = typeof DiagnosticUpdate.Type
export const DiagnosticUpdate = Schema.Struct({key: Schema.String, result: DiagnosticResult, scope: LogScope})

export type LogDirection = typeof LogDirection.Type
export const LogDirection = Schema.Literals(['next', 'previous'])

export type DiagnosticSelection = {
	span: Option.Option<ReturnType<typeof diagnosticOf>>
	trace: Option.Option<ReturnType<typeof diagnosticOf>>
}

function diagnosticOf(id: TraceId, span: Option.Option<SpanLocator>, state: Option.Option<DiagnosticState>) {
	const scope = Option.match(span, {onNone: () => id, onSome: locator => `${id}:${spanKey(locator)}`})
	const current = Option.filter(state, saved => saved.scope === scope)
	const history = Option.match(current, {onNone: () => [], onSome: saved => saved.history})
	const key = encodeDiagnostic({after: Array.last(history), id, span})
	const value = Option.flatMap(current, saved => saved.value)
	const result = pipe(
		value,
		Option.filter(read => read.key === key),
		Option.match({onNone: () => AsyncResult.initial(), onSome: read => read.result})
	)
	const present = Option.filter(AsyncResult.value(result), DiagnosticRead.isAnyOf(['Present']))

	return {
		attributes: pipe(
			value,
			Option.flatMap(read => AsyncResult.value(read.result)),
			Option.filter(DiagnosticRead.isAnyOf(['Present'])),
			Option.flatMap(page => page.attributes)
		),
		history,
		key,
		next: Option.flatMap(present, page => page.next),
		present,
		result,
		scope,
		value
	}
}

export function changePage(
	diagnostics: DiagnosticStates,
	reads: DiagnosticSelection,
	request: {readonly direction: LogDirection; readonly scope: LogScope}
) {
	return Option.map(reads[request.scope], page => ({
		...diagnostics,
		[request.scope]: Option.some({
			history:
				request.direction === 'previous'
					? Array.take(page.history, page.history.length - 1)
					: [...page.history, ...Option.toArray(page.next)],
			scope: page.scope,
			value: page.value
		} satisfies DiagnosticState)
	}))
}

// A deliberate locator never borrows a different span's diagnostic.
export function spanOf(trace: TraceTree, picked: Option.Option<SpanLocator>) {
	return pipe(
		picked,
		Option.orElse(() => trace.failure),
		Option.orElse(() =>
			pipe(
				trace.spans,
				Array.findFirst(span => span.depth === 0),
				Option.map(locatorOf)
			)
		)
	)
}

export function diagnosticReads(
	timeline: Option.Option<TraceRead>,
	pickedSpan: Option.Option<SpanLocator>,
	diagnostics: DiagnosticStates
) {
	return pipe(
		timeline,
		Option.filter(TraceRead.isAnyOf(['Present'])),
		Option.match({
			onNone: Function.constant<DiagnosticSelection>({span: Option.none(), trace: Option.none()}),
			onSome: result =>
				({
					span: Option.map(spanOf(result.trace, pickedSpan), locator =>
						diagnosticOf(result.trace.id, Option.some(locator), diagnostics.span)
					),
					trace: Option.some(diagnosticOf(result.trace.id, Option.none(), diagnostics.trace))
				}) satisfies DiagnosticSelection
		})
	)
}

export function traceReadState(
	timeline: AsyncResult.AsyncResult<TraceRead, ScopeReadFailure>,
	diagnostics: DiagnosticSelection
) {
	const reads = Array.getSomes(
		Array.map([diagnostics.span, diagnostics.trace], item => Option.map(item, value => value.result))
	)
	return {
		diagnosticState: readState(reads),
		signInReads: Array.filter<AsyncResult.AsyncResult<unknown, ScopeReadFailure>>([timeline, ...reads], result =>
			Option.exists(AsyncResult.cause(result), needsSignInCause)
		),
		traceState: readState([timeline])
	}
}

function diagnosticSubscription<M>(
	receive: (update: DiagnosticUpdate) => M,
	scope: LogScope,
	page: Option.Option<ReturnType<typeof diagnosticOf>>
) {
	return Option.map(page, value =>
		Subscription.make(`Scope/Diagnostic/${scope}`, value.key, current =>
			observeRead(
				ScopeReads.useSync(reads => reads.diagnostic(current)),
				result => receive({key: current, result, scope})
			)
		)
	)
}

export function diagnosticSubscriptions<M>(reads: DiagnosticSelection, receive: (update: DiagnosticUpdate) => M) {
	return Array.getSomes([
		diagnosticSubscription(receive, 'span', reads.span),
		diagnosticSubscription(receive, 'trace', reads.trace)
	])
}

export function recordDiagnostic(diagnostics: DiagnosticStates, reads: DiagnosticSelection, update: DiagnosticUpdate) {
	return pipe(
		reads[update.scope],
		Option.filter(page => page.key === update.key),
		Option.map(page => ({
			...diagnostics,
			[update.scope]: Option.some({
				history: page.history,
				scope: page.scope,
				value: Option.some({key: page.key, result: update.result})
			} satisfies DiagnosticState)
		}))
	)
}

export function logRows(page: Option.Option<ReturnType<typeof diagnosticOf>>) {
	return {
		entries: pipe(
			page,
			Option.flatMap(value => value.present),
			Option.match({
				onNone: Array.empty,
				onSome: result =>
					Array.map(result.logs, log => ({
						failed: log.severity >= 17,
						id: `${log.id}`,
						text: log.message,
						time: inZone(log.time, 'millisecond')
					}))
			})
		),
		// A page is on its way: the first one, or one a click asked for.
		loading: Option.exists(page, value => AsyncResult.isInitial(value.result)),
		next: Option.exists(page, value => Option.isSome(value.next)),
		previous: Option.exists(page, value => Array.isReadonlyArrayNonEmpty(value.history))
	}
}

type Wrapped = typeof Wrapped.Type
const Wrapped = Schema.Record(Schema.String, Schema.Json)

function urlLabel(url: URL) {
	return `${url.host}${url.pathname}`
}

function httpUrl(value: string) {
	if (!URL.canParse(value)) return undefined
	const url = new URL(value)
	if (url.protocol === 'http:' || url.protocol === 'https:') return url
	return undefined
}

export function spanDetail(span: TraceSpan, values: Attributes) {
	const failure = pipe(
		span.error,
		Option.orElse(() => span.exception),
		Option.map(message =>
			pipe(
				message,
				String.match(/^StatusCode error \((?<status>\d{3}) (?<method>\w+) (?<address>https?:\/\/[^\s)]+)\)$/u),
				Option.match({
					onNone: () => ({message, title: span.status === 'denied' ? 'Denied' : 'Error'}),
					onSome: parts => {
						const address = parts.groups?.['address'] ?? ''
						const label = pipe(
							httpUrl(address),
							Option.fromUndefinedOr,
							Option.map(urlLabel),
							Option.getOrElse(() => address)
						)
						return {
							message: `${parts[2]} ${label} · ${parts[1]}`,
							title: pipe(
								STATUS,
								Record.get(parts[1] ?? ''),
								Option.getOrElse(() => `HTTP ${parts[1]}`)
							)
						}
					}
				})
			)
		)
	)
	const failing = span.status === 'failed'
	const attributes = pipe(
		Record.toEntries(values),
		Array.filter(entry => entry[0] !== 'service.name'),
		Array.map(entry => {
			if (Predicate.isString(entry[1]) || Predicate.isNumber(entry[1]) || Predicate.isBoolean(entry[1])) {
				return {key: entry[0], value: `${entry[1]}`}
			}
			return {
				key: entry[0],
				value: pipe(
					Schema.decodeUnknownOption(Wrapped)(entry[1]),
					Option.flatMap(wrapped => Array.head(Record.values(wrapped))),
					Option.filter(inner => Predicate.isString(inner) || Predicate.isNumber(inner) || Predicate.isBoolean(inner)),
					Option.match({onNone: () => Formatter.formatJson(entry[1]), onSome: inner => `${inner}`})
				)
			}
		})
	)
	const status = Array.findFirst(attributes, attribute => attribute.key === 'http.response.status_code')

	const fields = pipe(
		attributes,
		Array.filter(
			attribute =>
				attribute.value !== span.name &&
				attribute.key !== 'trace.label' &&
				!(failing && Array.contains(HTTP_ATTRIBUTES, attribute.key)) &&
				(attribute.key !== 'error.type' || !Option.exists(status, code => code.value === attribute.value))
		),
		Array.map(attribute => {
			if (attribute.key === 'url.full') {
				const url = httpUrl(attribute.value)
				if (url !== undefined) return {id: 'attribute:url.full', label: 'URL', url: url.href, value: urlLabel(url)}
			}
			return {id: `attribute:${attribute.key}`, label: attribute.key, url: undefined, value: attribute.value}
		})
	)

	return {
		failed: span.status === 'failed',
		failure,
		fields,
		row: {
			id: 'span',
			line: `${appName(span.service)} · at ${durationOf(span.offsetMs)}`,
			overline: Option.none(),
			problem: Option.none(),
			summary: Option.none(),
			title: span.name,
			trailing: Option.some(durationOf(span.durationMs))
		} satisfies RowData
	}
}

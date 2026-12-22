import {Array, DateTime, Equal, Function, Number, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Subscription} from 'effect/ui'

import {STATUS, inZone, shortHash} from '@deslop/components/format'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'

import {ScopeReadFailure, ScopeReads, readProblem} from '#reads'

import {DiagnosticQuery, DiagnosticRead, LogCursor, LogId, LogLevel, SpanLocator} from './contract.ts'
import type {Attributes, DiagnosticLog, TraceId, TraceSpan} from './contract.ts'
import {
	diagnosticText,
	failureMessage,
	failureSummary,
	httpStatusLabel,
	isPrivateAttribute,
	logLevelOf,
	logSummary,
	plainAddress,
	wordsIn
} from './shared.ts'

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

export type DiagnosticResult = typeof DiagnosticResult.Type
export const DiagnosticResult = AsyncResult.Schema({error: ScopeReadFailure, success: DiagnosticRead})
export type LogScope = typeof LogScope.Type
export const LogScope = Schema.Literals(['span', 'trace'])

// A log line as every surface draws it, with its level and the second it was written.
export type LogEntry = typeof LogEntry.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Screen state inside the Effect UI model, which updates it by spreading records.
export const LogEntry = Schema.Struct({
	failed: Schema.Boolean,
	id: LogId,
	level: LogLevel,
	text: Schema.String,
	time: Schema.String
})

function entryOf(log: DiagnosticLog) {
	const level = logLevelOf(log.severity)
	return {
		failed: level === 'error',
		id: log.id,
		level,
		text: logSummary(log.message, level),
		time: inZone(log.time, 'second')
	} satisfies LogEntry
}

export type DiagnosticState = typeof DiagnosticState.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Screen state inside the Effect UI model, which updates it by spreading records.
export const DiagnosticState = Schema.Struct({
	// The lines of the pages already read past, worded once and kept above the page the cursor reads.
	earlier: Schema.Array(LogEntry),
	history: Schema.Array(LogCursor),
	scope: Schema.String,
	value: Schema.OptionFromOptionalKey(Schema.Struct({key: DiagnosticQuery, result: DiagnosticResult}))
})

export type DiagnosticStates = typeof DiagnosticStates.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Screen state inside the Effect UI model, which updates it by spreading records.
export const DiagnosticStates = Schema.Struct({
	span: Schema.OptionFromOptionalKey(DiagnosticState),
	trace: Schema.OptionFromOptionalKey(DiagnosticState)
})

export type DiagnosticUpdate = typeof DiagnosticUpdate.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The fields of the Diagnostic message, which Effect UI builds as its own tagged record.
export const DiagnosticUpdate = Schema.Struct({key: DiagnosticQuery, result: DiagnosticResult, scope: LogScope})

export type DiagnosticSelection = {
	span: Option.Option<ReturnType<typeof diagnosticOf>>
	trace: Option.Option<ReturnType<typeof diagnosticOf>>
}

export function diagnosticOf(id: TraceId, span: Option.Option<SpanLocator>, state: Option.Option<DiagnosticState>) {
	const scope = Option.match(span, {onNone: () => id, onSome: locator => `${id}:${SpanLocator.key(locator)}`})
	const current = Option.filter(state, saved => saved.scope === scope)
	const history = Option.match(current, {onNone: () => [], onSome: saved => saved.history})
	const earlier = Option.match(current, {onNone: () => [], onSome: saved => saved.earlier})
	const key = DiagnosticQuery.make({after: Array.last(history), id, span})
	const value = Option.flatMap(current, Struct.get('value'))
	const result = pipe(
		value,
		Option.filter(read => Equal.equals(read.key, key)),
		Option.match({onNone: () => AsyncResult.initial(), onSome: read => read.result})
	)
	const present = Option.filter(AsyncResult.value(result), DiagnosticRead.isAnyOf(['Present']))

	return {
		attributes: pipe(
			value,
			Option.flatMap(read => AsyncResult.value(read.result)),
			Option.filter(DiagnosticRead.isAnyOf(['Present'])),
			Option.flatMap(Struct.get('attributes'))
		),
		earlier,
		history,
		key,
		next: Option.flatMap(present, Struct.get('next')),
		present,
		result,
		scope,
		value
	}
}

// The next page of a scope's entries joins those shown, which stay in place above it while it loads.
export function changePage(
	diagnostics: DiagnosticStates,
	reads: DiagnosticSelection,
	request: {readonly scope: LogScope}
) {
	return Option.flatMap(reads[request.scope], page =>
		Option.map(
			Option.all({next: page.next, present: page.present}),
			found =>
				({
					...diagnostics,
					[request.scope]: Option.some({
						earlier: [...page.earlier, ...Array.map(found.present.logs, entryOf)],
						history: [...page.history, found.next],
						scope: page.scope,
						value: page.value
					} satisfies DiagnosticState)
				}) satisfies DiagnosticStates
		)
	)
}

function diagnosticSubscription<M>(
	receive: (update: DiagnosticUpdate) => M,
	scope: LogScope,
	page: Option.Option<ReturnType<typeof diagnosticOf>>
) {
	return Option.map(page, value => {
		// Capture just the query for the stream, leaving earlier pages collectible.
		const key: DiagnosticQuery = value.key
		const deps = Option.match(key.after, {
			onNone: () => [value.scope],
			onSome: cursor => [value.scope, cursor.id, DateTime.toEpochMillis(cursor.time)]
		})
		return Subscription.make(`Scope/Diagnostic/${scope}/${value.scope}`, deps, () =>
			observeRead(
				ScopeReads.useSync(reads => reads.diagnostic(key)),
				result => receive({key, result, scope})
			)
		)
	})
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
		Option.filter(page => Equal.equals(page.key, update.key)),
		Option.map(page => ({
			...diagnostics,
			[update.scope]: Option.some({
				earlier: page.earlier,
				history: page.history,
				scope: page.scope,
				value: Option.some({key: page.key, result: update.result})
			} satisfies DiagnosticState)
		}))
	)
}

// A scope's entries, oldest first, each with its level and the second it was written; `more` holds the place of the page that follows, read once it comes on screen, and stays while that page loads. Reconnecting resumes the cursor after the entries already read.
export function logRows(page: Option.Option<ReturnType<typeof diagnosticOf>>) {
	const result = Option.getOrUndefined(page)?.result ?? AsyncResult.initial()
	const problem = Option.isSome(blockingFailure(result)) ? readProblem(result) : undefined
	return {
		entries: Option.match(page, {
			onNone: Array.empty<LogEntry>,
			onSome: value => [
				...value.earlier,
				...Option.match(value.present, {onNone: Array.empty, onSome: found => Array.map(found.logs, entryOf)})
			]
		}),
		more: Option.exists(
			page,
			value =>
				Predicate.isUndefined(problem) &&
				(Option.isSome(value.next) || (Option.isNone(value.present) && Array.isReadonlyArrayNonEmpty(value.history)))
		),
		// Which page the place of the next one follows, so each page's place is a row of its own.
		pages: Option.match(page, {onNone: Function.constant(0), onSome: value => value.history.length}),
		problem
	}
}

export type Wrapped = typeof Wrapped.Type
export const Wrapped = Schema.Record(Schema.String, Schema.Json)

function httpUrl(value: string) {
	if (!URL.canParse(value)) return undefined
	const url = new URL(value)
	if (url.protocol === 'http:' || url.protocol === 'https:') return url
	return undefined
}

function httpDetailFromUrl(name: string, method: Option.Option<string>, address: string) {
	return Option.map(Option.fromUndefinedOr(httpUrl(address)), url => {
		const path = plainAddress(url.pathname)
		if (name === Option.match(method, {onNone: () => path, onSome: verb => `${verb} ${path}`})) {
			return url.host
		}
		return Option.match(method, {onNone: () => `${url.host}${path}`, onSome: verb => `${verb} ${url.host}${path}`})
	})
}

function httpStatusFromAttributes(attributes: Attributes) {
	const code = attributes['http.response.status_code']
	if (Schema.is(Schema.Int)(code) && Number.between(code, {maximum: 599, minimum: 100})) return Option.some(`${code}`)
	if (Predicate.isString(code) && Option.isSome(String.match(code, /^[1-5]\d{2}$/u))) return Option.some(code)
	return Option.none<string>()
}

// One failed span's concise error and non-redundant HTTP target detail, shared by web and MCP trace details.
export function spanFailureText(
	span: TraceSpan,
	attributes: Option.Option<Attributes> = Option.none(),
	raw = failureMessage(span)
) {
	const message = Option.filter(raw, text => String.trim(text) !== span.name)
	const trimmed = Option.map(message, String.trim)
	const attrDetail = Option.flatMap(attributes, values => {
		const method = pipe(values, Record.get('http.request.method'), Option.filter(Predicate.isString))
		return pipe(
			Record.get(values, 'url.full'),
			Option.filter(Predicate.isString),
			Option.flatMap(address => httpDetailFromUrl(span.name, method, address))
		)
	})
	const parsedStatus = pipe(
		trimmed,
		Option.flatMap(text =>
			String.match(text, /^StatusCode error \((?<status>\d{3}) (?<method>\w+) (?<address>https?:\/\/\S+)\)$/u)
		),
		Option.map(matched => ({
			detail: httpDetailFromUrl(
				span.name,
				Option.fromUndefinedOr(matched.groups?.['method']),
				matched.groups?.['address'] ?? ''
			),
			error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))
		}))
	)
	const parsedCode = pipe(
		trimmed,
		Option.flatMap(text => String.match(text, /^(?:HTTP\s+)?(?<status>[45]\d{2})$/u)),
		Option.map(matched => ({detail: attrDetail, error: Option.some(httpStatusLabel(matched.groups?.['status'] ?? ''))}))
	)
	return pipe(
		parsedStatus,
		Option.orElse(() => parsedCode),
		Option.getOrElse(() =>
			Option.match(message, {
				onNone: () => ({
					detail: attrDetail,
					error: Option.some(
						pipe(
							attributes,
							Option.flatMap(httpStatusFromAttributes),
							Option.match({onNone: Function.constant(STATUS.failed), onSome: httpStatusLabel})
						)
					)
				}),
				onSome: text => ({
					detail: attrDetail,
					error: Option.some(String.replaceAll(text, /https?:\/\/\S+/giu, '[URL]'))
				})
			})
		)
	)
}

// Only human-facing views condense process output. The tool result keeps the diagnostic.
export function spanSummary(span: TraceSpan, attributes: Option.Option<Attributes> = Option.none()) {
	const cause = spanFailureText(span, attributes)
	const summary = Option.map(cause.error, failureSummary)
	return {
		detail: pipe(
			cause.detail,
			Option.map(String.slice(0, 72)),
			Option.orElse(() => Option.flatMap(summary, Struct.get('detail')))
		),
		error: Option.map(summary, Struct.get('headline'))
	}
}

// A span's attributes, without what its failure already says, and its name.
export function spanDetail(span: TraceSpan, values: Attributes) {
	const failing = span.status === 'failed'
	const attributes = pipe(
		Record.toEntries(values),
		Array.filter(
			entry =>
				entry[0] !== 'service.name' &&
				Option.isNone(String.match(entry[0], /(?:^|[._-])(?:parent[._-]?)?span[._-]?id$/iu))
		),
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
					Option.match({onNone: () => wordsIn(entry[1]), onSome: inner => `${inner}`})
				)
			}
		})
	)
	return {
		fields: pipe(
			attributes,
			Array.filter(
				attribute =>
					attribute.value !== span.name &&
					attribute.value !== span.spanId &&
					attribute.key !== 'trace.label' &&
					Option.isNone(
						String.match(
							attribute.key,
							/(?:^|[._-])(?:stderr|stacktrace|stack|cause|exception\.message|error\.message)$/iu
						)
					) &&
					!isPrivateAttribute(attribute.key) &&
					// A value of several lines is a dump, and one that carries something private stays with the agents' tools.
					Option.isNone(String.match(attribute.value, /[\r\n]/u)) &&
					!String.includes(diagnosticText(attribute.value), '[private]') &&
					!Option.contains(failureMessage(span), attribute.value) &&
					!(failing && Array.contains(HTTP_ATTRIBUTES, attribute.key)) &&
					(attribute.key !== 'error.type' ||
						!pipe(
							attributes,
							Array.findFirst(found => found.key === 'http.response.status_code'),
							Option.exists(code => code.value === attribute.value)
						))
			),
			Array.map(attribute => {
				if (attribute.key === 'url.full') {
					const url = httpUrl(attribute.value)
					if (Predicate.isNotUndefined(url)) {
						// Its query can carry a key, so neither the words nor the link keep it.
						const address = plainAddress(url.href)
						return {
							full: address,
							id: 'attribute:url.full',
							label: 'URL',
							url: address,
							value: String.replace(address, `${url.protocol}//`, '')
						}
					}
				}
				const value = plainAddress(attribute.value)
				return {
					full: value,
					id: `attribute:${attribute.key}`,
					label: attribute.key,
					url: undefined,
					value: shortHash(value)
				}
			})
		),
		title: span.name
	}
}

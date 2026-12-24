import {Array, Duration, Function, HashSet, Number, Option, Predicate, Record, String, pipe} from 'effect'
import type {Schema} from 'effect'

import {LOG_LEVELS, SpanLocator} from './contract.ts'
import type {LogLevel, OperationState, TraceSpan} from './contract.ts'

const CAUSES = [
	[
		/certificate[_ ]verify[_ ]failed|ssl certificate (?:problem|error)|unable to get local issuer|self.signed certificate|curl:?\s*\(60\)/iu,
		'SSL certificate verification failed'
	],
	[/timed out|Timeout(?:Exception|Error)|ETIMEDOUT|deadline exceeded|curl:?\s*\(28\)/iu, 'Connection timed out'],
	[/ECONNREFUSED|connection refused/iu, 'Connection refused'],
	[/ECONNRESET|connection reset/iu, 'Connection reset'],
	[/ENOTFOUND|EAI_AGAIN|could not resolve host|curl:?\s*\(6\)/iu, 'Host not found'],
	[/SQLITE_(?:BUSY|LOCKED)|database is locked/iu, 'Database is locked'],
	[/SQLITE_CONSTRAINT|constraint failed/iu, 'Database constraint failed'],
	[/SQLITE_READONLY/iu, 'Database is read-only'],
	[/SQLITE_CANTOPEN/iu, 'Cannot open database'],
	[/SQLITE_FULL|ENOSPC/iu, 'Disk is full'],
	[/ENOENT/iu, 'File not found'],
	[/EACCES|EPERM/iu, 'Permission denied']
] as const

// Name common HTTP failures even when the trace records only the numeric code.
export const HTTP_REASONS: Readonly<Record<string, string>> = {
	'400': 'Bad Request',
	'401': 'Unauthorized',
	'403': 'Forbidden',
	'404': 'Not Found',
	'405': 'Method Not Allowed',
	'408': 'Request Timeout',
	'409': 'Conflict',
	'429': 'Too Many Requests',
	'500': 'Internal Server Error',
	'502': 'Bad Gateway',
	'503': 'Service Unavailable',
	'504': 'Gateway Timeout'
}

// Minimum passing baseline samples required to establish a reliable usual duration.
export const BASELINE_MIN_SAMPLES = 5
// Historical lookback for the usual baseline duration (7 days).
export const BASELINE_DAYS = 7
// How many passes in a row say that a route which failed now and then is well again.
export const RECOVERY_PASSES = 3
// Reliable operation-level slowness thresholds.
export const SLOW_RATIO = 1.5
export const SLOW_MIN_EXCESS_MS = 50
export const SINGLE_SLOW_RATIO = 2.5
export const SINGLE_SLOW_MIN_EXCESS_MS = 200

// Whether an operation's current duration is reliably slower than its usual baseline.
export function isReliablySlow(duration: Duration.Duration, usual: Option.Option<Duration.Duration>, count: number) {
	if (count <= 0) return false
	return Option.exists(usual, baseline => {
		const currentMs = Duration.toMillis(duration)
		const usualMs = Duration.toMillis(baseline)
		const excess = currentMs - usualMs
		if (count >= 2) return currentMs >= usualMs * SLOW_RATIO && excess >= SLOW_MIN_EXCESS_MS
		return currentMs >= usualMs * SINGLE_SLOW_RATIO && excess >= SINGLE_SLOW_MIN_EXCESS_MS
	})
}

// Classify an operation from settled window outcomes and a reliable usual baseline:
// - failing: all runs failed, or an unbroken streak of 2+ failures at the tail.
// - recovered: failed earlier in the window, then cleanly recovered (no interleaved flapping, or enough consecutive trailing passes).
// - partial: mixed passes and failures that are neither fully down nor cleanly recovered.
// - slow: all runs passed, and duration reliably exceeds usual.
// - healthy: all runs passed within usual duration (or insufficient baseline to claim slow).
export function classifyOperationState(stats: {
	readonly count: number
	readonly failures: number
	readonly interleavedPasses: number
	readonly p50Ms: Duration.Duration
	readonly trailingFailures: number
	readonly trailingPasses: number
	readonly usualMs: Option.Option<Duration.Duration>
}): OperationState {
	if (stats.failures > 0) {
		if (stats.failures === stats.count || stats.trailingFailures >= 2) return 'failing'
		if (stats.trailingPasses >= 1) {
			if (stats.interleavedPasses === 0 || stats.trailingPasses >= RECOVERY_PASSES) return 'recovered'
			return 'partial'
		}
		return 'partial'
	}
	return isReliablySlow(stats.p50Ms, stats.usualMs, stats.count) ? 'slow' : 'healthy'
}

// The complete diagnostic before presentation formatting.
export function failureMessage(span: {
	readonly error: Option.Option<string>
	readonly exception: Option.Option<string>
}) {
	return pipe(
		span.exception,
		Option.orElse(() => span.error),
		Option.filter(value => String.isNonEmpty(String.trim(value)))
	)
}

// A log's level from its OTLP severity number: 17 and above is an error.
export function logLevelOf(severity: number): LogLevel {
	if (severity >= LOG_LEVELS.error) return 'error'
	if (severity >= LOG_LEVELS.warn) return 'warn'
	if (severity >= LOG_LEVELS.info) return 'info'
	if (severity >= LOG_LEVELS.debug) return 'debug'
	return 'trace'
}

// Where a failure began: each failed span with no failed child in the walked tree, as Effect marks every span a failure passes through as failed. The walk already broke any loop in the spans' parents, so the trace's verdict and its rows read the same tree.
export function brokenSpans(spans: readonly TraceSpan[]) {
	const failed = Array.filter(spans, span => span.status === 'failed')
	const parents = HashSet.fromIterable(
		Array.flatMap(failed, span => Option.toArray(Option.map(span.parent, SpanLocator.key)))
	)
	return pipe(
		failed,
		Array.filter(span => !span.failedChildOmitted),
		Array.map(SpanLocator.key),
		Array.filter(key => !HashSet.has(parents, key)),
		HashSet.fromIterable
	)
}

export function httpStatusLabel(code: string) {
	const reason = HTTP_REASONS[code]
	return Predicate.isUndefined(reason) ? `HTTP ${code}` : `HTTP ${code} · ${reason}`
}

// Whether an attribute's key says it holds a credential, what an address carries or who a visitor is. How many tokens a model used is none of them.
export function isPrivateAttribute(key: string) {
	return (
		Option.isNone(String.match(key, /^gen_ai\.usage\.\w+_tokens$/u)) &&
		Option.isSome(
			String.match(
				key,
				/authorization|cookie|token|secret|passw(?:or)?d|credential|api[._-]?key|forwarded|e-?mail|(?:^|[._-])user(?:[._-]?(?:agent|id|login|name)|[._-]profile[\w.-]*)$|(?:^|[._-])ip$|(?:client|remote)[._-]?(?:addr(?:ess)?|ip)$|^(?:client|enduser|user|user_agent)\.|^http\.(?:client_ip|request\.header\.)|^net(?:work)?\.(?:sock\.)?peer|^url\.(?:query|fragment|user)$/iu
			)
		)
	)
}

function leaves(value: Schema.Json): string[] {
	if (Array.isArray<Schema.Json>(value)) return Array.flatMap(value, leaves)
	if (String.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) return [`${value}`]
	// OTLP sends each pair as its key beside its value.
	if (Predicate.isNull(value) || (String.isString(value['key']) && isPrivateAttribute(value['key']))) return []
	return Array.flatMap(Record.toEntries(value), entry => (isPrivateAttribute(entry[0]) ? [] : leaves(entry[1])))
}

// The words of a structured value, as a log line or an attribute can be one, without what its private keys hold.
export function wordsIn(value: Schema.Json) {
	return Array.join(leaves(value), ' ')
}

// An address or a path without its query and its account, either of which can carry a key, and without the person it is about, as GitHub's `/users/name`.
export function plainAddress(text: string) {
	return pipe(
		text,
		String.replaceAll(/(?<=\/[^\s?#]*)[?#]\S*/gu, ''),
		String.replaceAll(/(?<=:\/\/)[^\s/@]*@/gu, ''),
		String.replaceAll(/(?<=\/users\/)[^\s/]+/gu, ':user')
	)
}

// Words without the credentials and the people in them, as every name and text leaves here: what a private key holds, and an address of either kind. A line can be a megabyte, so a key is only looked for within a bounded word.
export function publicText(text: string) {
	return pipe(
		text,
		String.replaceAll(/\b(?:Bearer|Basic)\s+[^\s,;]+/giu, '[private]'),
		String.replaceAll(
			/["']?(?<![\w-])[\w-]{0,64}(?:authorization|cookie|passw(?:or)?d|token|secret|api[_-]?key|credential)[\w-]{0,64}["']?\s*[:=]\s*[^\r\n]+/giu,
			'[private]'
		),
		// Who a visitor is ends with its value, so the words after it stay.
		String.replaceAll(
			/["']?(?<![\w.-])[\w.-]{0,64}(?:user[._-]?(?:agent|id|login|name)|e-?mail|(?:client|connecting|real|remote)[._-]?(?:addr(?:ess)?|ip))["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;)}\]]+)/giu,
			'[private]'
		),
		String.replaceAll(/(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/giu, '[private]'),
		plainAddress
	)
}

// The same boundary for result text, timeline logs and expanded details, which leave out whole addresses too.
export function diagnosticText(text: string) {
	return pipe(text, String.replaceAll(/https?:\/\/[^\s]+/giu, '[URL]'), publicText)
}

function clipped(limit: number) {
	return (text: string) =>
		text.length <= limit ? text : `${String.trimEnd(String.slice(text, 0, Number.decrement(limit)))}…`
}

// A clause as words for a person: without the marks left where an address or something private stood, and none at all where what is left is data or code, not a sentence.
function wordsOf(clause: string) {
	return pipe(
		clause,
		String.replaceAll(/\s*(?:\b(?:at|by|for|from|of|to|via)\s+)?\[(?:URL|private)\]/giu, ''),
		String.trim,
		Option.liftPredicate(text => Option.isSome(String.match(text, /^[\p{L}\p{N}“‘'"][^{}<>]*$/u)))
	)
}

// Prefer the actual error over progress, retries, command arguments and stack frames.
export function failureSummary(raw: string) {
	const text = pipe(
		raw,
		// oxlint-disable-next-line no-control-regex -- Strip the ANSI colour sequences emitted by command-line tools.
		String.replaceAll(/\u001b\[[\d;]*m/gu, ''),
		diagnosticText
	)
	const lines = pipe(
		text,
		String.split(/[\r\n]+/u),
		Array.map(String.trim),
		Array.filter(
			line =>
				String.isNonEmpty(line) &&
				Option.isNone(
					String.match(line, /^(?:at |File "|warning:|command failed:|stderr:*$|traceback |\[download\])/iu)
				)
		)
	)
	const line = pipe(
		lines,
		Array.findLast(value => Option.isSome(String.match(value, /^(?:error:|caused by:|\w+Error:)/iu))),
		Option.getOrElse(() => lines[0] ?? '')
	)
	const message = pipe(
		line,
		String.replace(/^\(FiberFailure\)\s*/u, ''),
		String.replace(/^(?:(?:\w*(?:Error|Exception)|caused by|stderr):\s*)+/iu, ''),
		String.replace(/^\[[^\]]+\]\s*(?:[\w-]+:\s*)?/u, ''),
		String.replace(/^SQLITE_\w+:\s*/u, ''),
		String.replace(/^curl:?\s*\(\d+\)\s*/iu, ''),
		String.trim
	)
	const parts = String.split(message, /(?:[.;]\s+|:\s+|\s+\(caused by|\s+at \S+\s*\()/iu)
	const clause = Option.getOrElse(wordsOf(parts[0]), Function.constant('Operation failed'))
	const status = Option.getOrUndefined(
		String.match(
			message,
			/(?:\bHTTP(?:\/\d(?:\.\d)?| Error)?\s+|StatusCode error \(|returned error: |^(?=[45]\d\d$))(?<code>[45]\d\d)\b/iu
		)
	)?.groups?.['code']
	const headline = pipe(
		CAUSES,
		Array.findFirst(pair => Option.isSome(String.match(line, pair[0]))),
		Option.match({
			onNone: () => (Predicate.isUndefined(status) ? clipped(60)(clause) : httpStatusLabel(status)),
			onSome: pair => pair[1]
		})
	)
	const curl = Option.getOrUndefined(String.match(line, /curl:?\s*\((?<code>\d+)\)/iu))?.groups?.['code']
	const youtube = Option.isSome(String.match(text, /yt-dlp|\[youtube\]/iu))
	const issuer = Option.isSome(String.match(line, /unable to get local issuer/iu))
	const reason = headline === clipped(60)(clause) ? parts[1] : message
	const context = Predicate.isNotUndefined(status) && String.startsWith(message, 'HTTP') ? undefined : reason
	return {
		detail: pipe(
			[
				youtube
					? `yt-dlp: ${clause}`
					: pipe(Option.fromUndefinedOr(context), Option.flatMap(wordsOf), Option.getOrUndefined),
				issuer ? 'Missing issuer' : undefined,
				Predicate.isUndefined(curl) ? undefined : `curl ${curl}`
			],
			Array.filter(Predicate.isNotUndefined),
			Array.filter(value => String.isNonEmpty(value) && String.toLowerCase(value) !== String.toLowerCase(headline)),
			Array.join(' · '),
			clipped(68),
			Option.liftPredicate(String.isNonEmpty)
		),
		headline
	}
}

export function logSummary(message: string, level: string) {
	if (level === 'error') return failureSummary(message).headline
	const text = diagnosticText(message)
	if (Option.isNone(String.match(text, /[\r\n]/u))) return text
	return pipe(text, String.split(/[\r\n]+/u), Array.headNonEmpty, clipped(68))
}

// Rows name the cause alone. The waterfall identifies the span, or it stands in here when there is no message.
export function causeOf(failure: {readonly error: Option.Option<string>; readonly span: string}) {
	return Option.match(failure.error, {
		onNone: () => publicText(failure.span),
		onSome: error => failureSummary(error).headline
	})
}

// The spans that say how long a run took: it is over when its work is, not when a subscription it opened closes, unless it is one itself.
export function workOf(spans: readonly TraceSpan[]) {
	const work = Array.filter(spans, span => !span.streamed)
	return Array.isArrayEmpty(work) ? spans : work
}

// From a moment of a trace to when the last of these spans ended.
export function lengthOf(spans: readonly TraceSpan[], from: Duration.Duration) {
	return pipe(
		spans,
		Array.reduce(from, (end, span) => Duration.max(end, Duration.sum(span.offsetMs, span.durationMs))),
		Duration.subtract(from)
	)
}

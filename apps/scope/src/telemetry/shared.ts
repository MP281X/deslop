import {Array, Duration, Function, HashSet, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {LOG_LEVELS, SpanLocator} from './contract.ts'
import type {AppState, LogLevel, OperationState, TraceSpan} from './contract.ts'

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
// Excess above usual must exceed both a relative ratio and a small ms floor so fast-op jitter never flashes orange.
export const EXCESS_RATIO = 1.05
export const EXCESS_MIN_MS = 5
// Reliable operation-level slowness thresholds.
export const SLOW_RATIO = 1.5
export const SLOW_MIN_EXCESS_MS = 50
export const SINGLE_SLOW_RATIO = 2.5
export const SINGLE_SLOW_MIN_EXCESS_MS = 200

export const OPERATION_STATE_RANK: Readonly<Record<OperationState, number>> = {
	failing: 0,
	healthy: 4,
	partial: 1,
	recovered: 3,
	slow: 2
}

export const APP_STATE_RANK: Readonly<Record<AppState, number>> = {...OPERATION_STATE_RANK, quiet: 5}

// Excess duration above a reliable usual baseline; returns 0 when within usual or when no reliable baseline exists.
export function excessOverUsual(durationMs: number, usualMs: Option.Option<number>) {
	return Option.match(usualMs, {
		onNone: Function.constant(0),
		onSome: usual => {
			if (usual < 0 || durationMs <= usual * EXCESS_RATIO) return 0
			const delta = durationMs - usual
			return delta >= EXCESS_MIN_MS ? delta : 0
		}
	})
}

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
// - recovered: failed earlier in the window, then cleanly recovered (no interleaved flapping, or 3+ consecutive trailing passes).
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
			if (stats.interleavedPasses === 0 || stats.trailingPasses >= 3) return 'recovered'
			return 'partial'
		}
		return 'partial'
	}
	return isReliablySlow(stats.p50Ms, stats.usualMs, stats.count) ? 'slow' : 'healthy'
}

// Roll up operation states to an app's state, worst active condition first; an app with no runs in the window is quiet.
export function rollupAppState(states: readonly OperationState[]): AppState {
	return Array.reduce<OperationState, AppState>(states, 'quiet', (worst, state) =>
		APP_STATE_RANK[state] < APP_STATE_RANK[worst] ? state : worst
	)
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

// Where a run spent its time: the span whose own time, its length less its children's, is longest, the root left out; none when the run is the root alone.
export function slowestSpan(spans: readonly TraceSpan[]) {
	const children = pipe(
		spans,
		Array.flatMap(span => Option.toArray(Option.map(span.parent, parent => ({key: SpanLocator.key(parent), span})))),
		Array.groupBy(Struct.get('key'))
	)
	return pipe(
		spans,
		Array.filter(span => span.depth > 0),
		Array.map(span => ({
			own: Number.max(
				0,
				Duration.toMillis(span.durationMs) -
					Number.sumAll(
						Array.map(children[SpanLocator.key(span)] ?? [], child => Duration.toMillis(child.span.durationMs))
					)
			),
			span
		})),
		Array.reduce(Option.none<{readonly own: number; readonly span: TraceSpan}>(), (slowest, entry) =>
			Option.exists(slowest, found => found.own >= entry.own) ? slowest : Option.some(entry)
		),
		Option.map(Struct.get('span'))
	)
}

export function httpStatusLabel(code: string) {
	const reason = HTTP_REASONS[code]
	return Predicate.isUndefined(reason) ? `HTTP ${code}` : `HTTP ${code} · ${reason}`
}

// Apply the same boundary to result text, timeline logs and expanded details.
export function diagnosticText(text: string) {
	return pipe(
		text,
		String.replaceAll(/https?:\/\/[^\s]+/giu, '[URL]'),
		String.replaceAll(/\b(?:Bearer|Basic)\s+[^\s,;]+/giu, '[credential]'),
		String.replaceAll(
			/\b(?:authorization|cookie|password|token|secret|api[_-]?key)\s*[:=]\s*[^\r\n]+/giu,
			'[credential]'
		)
	)
}

function clipped(limit: number) {
	return (text: string) =>
		text.length <= limit ? text : `${String.trimEnd(String.slice(text, 0, Number.decrement(limit)))}…`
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
	const clause = String.isNonEmpty(parts[0]) ? parts[0] : 'Operation failed'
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
				youtube ? `yt-dlp: ${clause}` : context,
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
	if (Option.isNone(String.match(message, /[\r\n]/u))) return message
	return pipe(message, diagnosticText, String.split(/[\r\n]+/u), Array.headNonEmpty, clipped(68))
}

// A bounded cause for each run on a live route, including the accessible label.
export function diagnosis(span: Parameters<typeof failureMessage>[0]) {
	return Option.map(failureMessage(span), message => failureSummary(message).headline)
}

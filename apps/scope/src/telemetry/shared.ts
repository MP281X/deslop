import {Array, HashSet, Option, String, pipe} from 'effect'

import {LOG_LEVELS, SpanLocator} from './contract.ts'
import type {LogLevel, TraceSpan} from './contract.ts'

// The diagnostic a failed span is remembered by: its exception's message or its status line, first line only, no stack trace.
export function diagnosis(span: {readonly error: Option.Option<string>; readonly exception: Option.Option<string>}) {
	return pipe(
		span.exception,
		Option.orElse(() => span.error),
		Option.map(message => pipe(message, String.split('\n'), Array.headNonEmpty, String.trim, String.slice(0, 300))),
		Option.filter(String.isNonEmpty)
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

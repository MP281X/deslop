import {Array, Option, String, pipe} from 'effect'

import type {LogLevel} from './contract.ts'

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
	if (severity >= 17) return 'error'
	if (severity >= 13) return 'warn'
	if (severity >= 9) return 'info'
	if (severity >= 5) return 'debug'
	return 'trace'
}

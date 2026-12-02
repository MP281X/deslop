import {Array, Boolean, DateTime, Duration, Function, Option, Record, Schema, String, Struct} from 'effect'

import type {
	RepositoryName,
	WorkflowJob,
	WorkflowJobId,
	WorkflowRun,
	WorkflowRunAttempt,
	WorkflowRunId,
	WorkflowStepNumber
} from './contract.ts'

import {skewOf, spanTiming} from '#ingestion/otlp.ts'
import {ServiceName, Span, SpanId, TraceId} from '#telemetry/contract.ts'

// A GitHub instant as exact epoch nanoseconds.
function nanos(time: DateTime.Utc) {
	return Duration.nanos(BigInt(DateTime.toEpochMillis(time)) * 1_000_000n)
}

function hex(value: number, width: number) {
	return String.padStart(value.toString(16), width, '0')
}

// A run attempt is one trace and its ids come from GitHub's, so each event joins it and a repeated delivery replaces what it sent.
export function traceIdOf(run: WorkflowRunId, attempt: WorkflowRunAttempt) {
	return TraceId.make(`${hex(run, 24)}${hex(attempt, 8)}`)
}

function runSpanId(run: WorkflowRunId) {
	return SpanId.make(`1${hex(run, 15)}`)
}

export function jobSpanId(job: WorkflowJobId) {
	return SpanId.make(`2${hex(job, 15)}`)
}

export function failedConclusion(conclusion: Option.Option<string>) {
	return Option.exists(conclusion, value => Array.contains(['failure', 'timed_out', 'startup_failure'], value))
}

export type CiSpan = typeof CiSpan.Type
const CiSpan = Schema.Struct({
	...Struct.pick(Span.fields, ['attributes', 'error', 'name', 'parentSpanId', 'spanId', 'status', 'traceId']),
	end: Schema.Option(Schema.Duration),
	start: Schema.Duration
})

function outcome(conclusion: Option.Option<string>, message: string) {
	if (failedConclusion(conclusion)) {
		return {error: Option.liftPredicate(message, String.isNonEmpty), status: 'failed'} as const
	}
	return {error: Option.none(), status: 'ok'} as const
}

export function ciSpans(
	repository: RepositoryName,
	spans: readonly CiSpan[],
	receivedAt: DateTime.Utc
): readonly Span[] {
	const skew = skewOf(
		Array.flatMap(spans, span => [span.start, ...Option.toArray(span.end)]),
		receivedAt
	)
	return Array.map(spans, span => ({
		...Struct.omit(span, ['end']),
		...spanTiming(span.start, span.end, skew),
		exception: Option.none(),
		run: Option.none(),
		runtime: 'ci',
		service: ServiceName.make(
			Boolean.match(String.isNonEmpty(repository), {onFalse: Function.constant('unknown'), onTrue: () => repository})
		),
		version: Option.none()
	}))
}

export function text(key: string, value: string) {
	return {key, value: {stringValue: value}}
}

// A workflow run as its trace's root: running, it has no end yet, so the trace lasts as long as its finished jobs.
export function runTrace(event: WorkflowRun): readonly CiSpan[] {
	return [
		{
			attributes: Record.fromEntries([
				['github.title', event.workflow_run.display_title],
				['github.event', event.workflow_run.event],
				['github.run_number', `${event.workflow_run.run_number}`],
				['github.run_attempt', `${event.workflow_run.run_attempt}`],
				[
					'trace.label',
					`#${event.workflow_run.run_number}${Boolean.match(event.workflow_run.run_attempt === 1, {
						onFalse: () => `.${event.workflow_run.run_attempt}`,
						onTrue: Function.constant('')
					})}`
				],
				['git.branch', Option.getOrElse(event.workflow_run.head_branch, Function.constant(''))],
				['git.commit', event.workflow_run.head_sha],
				['github.conclusion', Option.getOrElse(event.workflow_run.conclusion, Function.constant(''))],
				['url.full', event.workflow_run.html_url]
			]),
			end: Option.liftPredicate(nanos(event.workflow_run.updated_at), () => event.action === 'completed'),
			name: Option.getOrElse(event.workflow_run.name, () => event.workflow_run.display_title),
			parentSpanId: Option.none(),
			start: nanos(event.workflow_run.run_started_at),
			...outcome(event.workflow_run.conclusion, `${event.workflow_run.display_title} failed`),
			spanId: runSpanId(event.workflow_run.id),
			traceId: traceIdOf(event.workflow_run.id, event.workflow_run.run_attempt)
		}
	]
}

// The steps that ran, with the times GitHub gave them.
export function stepsOf(job: WorkflowJob['workflow_job']) {
	return Array.getSomes(
		Array.map(job.steps, step =>
			Option.map(Option.all({completed: step.completed_at, started: step.started_at}), times => ({...step, ...times}))
		)
	)
}

export function stepSpanId(job: WorkflowJobId, step: WorkflowStepNumber) {
	return SpanId.make(`3${hex(job, 12)}${hex(step, 3)}`)
}

// A job as a span with its steps beneath it, each step linking to its GitHub log.
export function jobTrace(event: WorkflowJob): readonly CiSpan[] {
	const job = event.workflow_job
	const traceId = traceIdOf(job.run_id, job.run_attempt)
	const steps = stepsOf(job)
	const failed = Array.findFirst(steps, step => failedConclusion(step.conclusion))
	const queued = Duration.toMillis(DateTime.distance(job.created_at, job.started_at))
	return [
		{
			attributes: Record.fromEntries([
				['github.runner', Option.getOrElse(job.runner_name, Function.constant(''))],
				['github.conclusion', Option.getOrElse(job.conclusion, Function.constant(''))],
				[
					'github.queued_ms',
					Boolean.match(Schema.is(Schema.Int)(queued), {onFalse: () => `${queued}`, onTrue: () => queued})
				],
				['url.full', job.html_url]
			]),
			end: Option.some(nanos(Option.getOrElse(job.completed_at, () => job.started_at))),
			name: job.name,
			parentSpanId: Option.some(runSpanId(job.run_id)),
			spanId: jobSpanId(job.id),
			start: nanos(job.started_at),
			...outcome(
				job.conclusion,
				Option.match(failed, {onNone: () => `${job.name} failed`, onSome: step => `${step.name} failed`})
			),
			traceId
		},
		...Array.map(steps, step => ({
			attributes: {
				'github.conclusion': Option.getOrElse(step.conclusion, Function.constant('')),
				'url.full': `${job.html_url}#step:${step.number}:1`
			},
			end: Option.some(nanos(step.completed)),
			name: step.name,
			parentSpanId: Option.some(jobSpanId(job.id)),
			spanId: stepSpanId(job.id, step.number),
			start: nanos(step.started),
			...outcome(step.conclusion, `${step.name} failed`),
			traceId
		}))
	]
}

// A runner command's severity as OTLP's: errors are 17, warnings 13, everything else info.

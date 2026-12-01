import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Filter,
	Function,
	HashMap,
	Number,
	Option,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import type {
	RepositoryName,
	WorkflowJob,
	WorkflowJobId,
	WorkflowRun,
	WorkflowRunAttempt,
	WorkflowRunId,
	WorkflowStepNumber
} from './contract.ts'

import type {ExportedLog} from '#ingestion/contract.ts'
import {skewOf, spanTiming} from '#ingestion/otlp.ts'
import type {LogGroup} from '#ingestion/otlp.ts'
import {ServiceName, Span, SpanId, TraceId} from '#telemetry/contract.ts'

// A runner line past this many characters is cut, so a line that never ends holds no more of the log in memory.
const LINE_LIMIT = 64 * 1024
// A log line as GitHub writes it: an ISO time, then the runner's message.
const LOG_LINE = /^(\d{4}-\d{2}-\d{2}T\S+Z) (.*)$/u
// A runner command such as `##[error]` or `[command]`; group and action markers only divide the page.
const LOG_COMMAND =
	/^(?:##)?\[(command|debug|error|group|endgroup|notice|section|start-action|end-action|warning)(?: [^\]]*)?\](.*)$/u
const ACTION_HEADER = /^Run (?:\.\/|docker:\/\/|[^\s/]+\/[^\s@]+@)/u
// oxlint-disable-next-line eslint/no-control-regex -- ANSI escapes start with the ESC control character.
const ANSI = /\u001B\[[0-9;]*m/gu
// A step an action runs rather than the workflow's own command: its output is setup, checkout or cleanup chatter.
const ACTION_STEP = /^(?:Run actions\/|Run \.\/|Post |Set up job$|Complete job$)/u

// A GitHub instant as exact epoch nanoseconds.
function nanos(time: DateTime.Utc) {
	return Duration.nanos(BigInt(DateTime.toEpochMillis(time)) * 1_000_000n)
}

function hex(value: number, width: number) {
	return String.padStart(width, '0')(value.toString(16))
}

// A run attempt is one trace and its ids come from GitHub's, so each event joins it and a repeated delivery replaces what it sent.
function traceIdOf(run: WorkflowRunId, attempt: WorkflowRunAttempt) {
	return TraceId.make(`${hex(run, 24)}${hex(attempt, 8)}`)
}

function runSpanId(run: WorkflowRunId) {
	return SpanId.make(`1${hex(run, 15)}`)
}

function jobSpanId(job: WorkflowJobId) {
	return SpanId.make(`2${hex(job, 15)}`)
}

function failedConclusion(conclusion: Option.Option<string>) {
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

function text(key: string, value: string) {
	return {key, value: {stringValue: value}}
}

function runIds(event: WorkflowRun) {
	return {
		spanId: runSpanId(event.workflow_run.id),
		traceId: traceIdOf(event.workflow_run.id, event.workflow_run.run_attempt)
	}
}

// A run's build number, with the attempt after a dot when it is not the first.
function runLabel(run: WorkflowRun['workflow_run']) {
	return `#${run.run_number}${Boolean.match(run.run_attempt === 1, {
		onFalse: () => `.${run.run_attempt}`,
		onTrue: Function.constant('')
	})}`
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
				['trace.label', runLabel(event.workflow_run)],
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
			...runIds(event)
		}
	]
}

// The steps that ran, with the times GitHub gave them.
function stepsOf(job: WorkflowJob['workflow_job']) {
	return Array.getSomes(
		Array.map(job.steps, step =>
			Option.map(Option.all({completed: step.completed_at, started: step.started_at}), times => ({...step, ...times}))
		)
	)
}

function stepSpanId(job: WorkflowJobId, step: WorkflowStepNumber) {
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
function severityOf(command: string) {
	if (command === 'error') return 17
	if (command === 'warning') return 13
	return 9
}

// A runner time as exact epoch nanoseconds: GitHub writes seven fractional digits, finer than a millisecond.
function lineNanos(stamp: string, time: DateTime.Utc) {
	const fraction = pipe(
		stamp,
		String.match(/\.(\d{1,9})Z$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match[1])),
		Option.getOrElse(Function.constant('')),
		String.padEnd(9, '0')
	)
	return Duration.nanos(BigInt(Math.floor(DateTime.toEpochMillis(time) / 1000)) * 1_000_000_000n + BigInt(fraction))
}

// A log's text as lines, each cut at LINE_LIMIT characters; only the line being read is held, never the whole log. The closing newline ends the last line only when the log ended cleanly, so a download cut mid-line leaves no half line.
export function logLines<E, R>(log: Stream.Stream<string, E, R>) {
	return pipe(
		log,
		Stream.concat(Stream.make('\n')),
		Stream.mapAccum(Function.constant(''), (partial, chunk) => {
			const lines = String.split(`${partial}${chunk}`, '\n')
			return [
				String.slice(0, LINE_LIMIT)(Array.lastNonEmpty(lines)),
				Array.map(Array.initNonEmpty(lines), String.slice(0, LINE_LIMIT))
			] as const
		})
	)
}

type RunnerLine = {
	readonly command: string
	readonly message: string
	readonly nanos: Duration.Duration
	readonly script: boolean
	readonly time: DateTime.Utc
}

// The runner prints scripts in cyan and action arguments under a with: or env: header.
function runPreamble(title: string, line: RunnerLine) {
	return (
		(line.script && title === `Run ${String.trim(line.message)}`) ||
		(Option.isSome(String.match(ACTION_HEADER)(title)) &&
			(line.message === 'with:' || line.message === 'env:' || line.command === 'endgroup'))
	)
}

function runnerBoundary(command: string, message: string) {
	if (command === '' && message === 'Post job cleanup.') return 'post'
	if (
		(command === 'debug' && message === 'Starting: Complete job') ||
		(command === '' &&
			Array.contains(
				[
					'Evaluate and set job outputs',
					'Evaluate and set environment url',
					'Uploading runner diagnostic logs',
					'Cleaning up orphan processes'
				],
				message
			))
	) {
		return 'complete'
	}
	return 'none'
}

function stepBoundary(name: string) {
	if (name === 'Complete job') return 'complete'
	if (name === 'Set up job') return 'none'
	if (String.startsWith('Post ')(name)) return 'post'
	return 'run'
}

type StepWindow = {
	readonly boundary: ReturnType<typeof stepBoundary>
	readonly end: number
	readonly number: WorkflowStepNumber
	readonly spanId: SpanId
	readonly start: number
}

function stepReader(job: WorkflowJob['workflow_job']) {
	const successful = Option.contains(job.conclusion, 'success')
	const steps = pipe(
		stepsOf(job),
		finished =>
			Boolean.match(successful, {
				onFalse: () => finished,
				onTrue: () =>
					pipe(
						finished,
						Array.filter(step => !Option.contains(step.conclusion, 'skipped')),
						Array.sortWith(step => step.number, Number.Order)
					)
			}),
		Array.map(
			step =>
				({
					boundary: stepBoundary(step.name),
					end: DateTime.toEpochMillis(step.completed),
					number: step.number,
					spanId: stepSpanId(job.id, step.number),
					start: DateTime.toEpochMillis(step.started)
				}) satisfies StepWindow
		)
	)
	const final = Array.last(steps)
	const seen = {
		active: Option.none<StepWindow>(),
		cleanup: Option.none<Duration.Duration>(),
		pending: Option.none<{readonly step: StepWindow; readonly title: string}>()
	}
	const jobSpan = jobSpanId(job.id)
	const spanOf = Option.match({onNone: () => jobSpan, onSome: (step: StepWindow) => step.spanId})
	function nextStep(boundary: StepWindow['boundary'], second: number) {
		const number = Option.match(seen.active, {onNone: Function.constant(0), onSome: step => step.number})
		return Array.findFirst(steps, step => step.number > number && step.start === second && step.boundary === boundary)
	}
	return (line: RunnerLine) => {
		const time = DateTime.toEpochMillis(line.time)
		function within(step: StepWindow) {
			return time >= step.start && time <= step.end
		}
		const exact = Array.findFirst(steps, within)
		if (!successful) return spanOf(exact)
		const second = Math.floor(time / 1000) * 1000
		for (const pending of Option.toArray(seen.pending)) {
			if (runPreamble(pending.title, line)) seen.active = Option.some(pending.step)
		}
		if (!line.script || String.trim(line.message) !== '') seen.pending = Option.none()
		if (line.command === 'group' && String.startsWith('Run ')(line.message)) {
			seen.pending = Option.map(nextStep('run', second), step => ({step, title: line.message}))
		}
		const boundary = runnerBoundary(line.command, line.message)
		// A runner can begin cleanup without a corresponding step in the job's metadata.
		if (
			boundary === 'complete' &&
			Option.isNone(seen.cleanup) &&
			Option.exists(final, step => step.boundary === 'run' && step.end === second)
		) {
			seen.cleanup = Option.some(line.nanos)
		}
		if (Option.exists(seen.cleanup, at => Duration.isGreaterThanOrEqualTo(line.nanos, at))) return jobSpan
		if (boundary !== 'none') {
			seen.active = Option.orElse(nextStep(boundary, second), () => seen.active)
		}
		// A completion reported to whole seconds includes that second.
		function inCompletionSecond(step: StepWindow) {
			return step.end === second && time >= step.start
		}
		return pipe(
			seen.active,
			Option.filter(step => within(step) || inCompletionSecond(step)),
			Option.orElse(() => exact),
			Option.orElse(() => Array.findLast(steps, inCompletionSecond)),
			spanOf
		)
	}
}

// One runner line as a log record, with reported times used where no runner header identifies the step.
function lineReader(event: WorkflowJob) {
	const traceId = traceIdOf(event.workflow_job.run_id, event.workflow_job.run_attempt)
	const spanOf = stepReader(event.workflow_job)
	return (raw: string) =>
		pipe(
			raw,
			String.trim,
			String.match(LOG_LINE),
			Option.flatMap(match => {
				const rawMessage = match[2] ?? ''
				const message = String.replaceAll(ANSI, '')(rawMessage)
				return Option.map(DateTime.make(match[1] ?? ''), date => ({
					...Option.match(String.match(LOG_COMMAND)(message), {
						onNone: () => ({command: '', message}),
						onSome: command => ({command: command[1] ?? '', message: command[2] ?? ''})
					}),
					nanos: lineNanos(match[1] ?? '', date),
					script: String.startsWith('\u001B[36;1m')(rawMessage),
					time: date
				}))
			}),
			Option.map(line => ({...line, spanId: spanOf(line)})),
			Option.filter(
				line => String.trim(line.message) !== '' && line.command !== 'group' && line.command !== 'endgroup'
			),
			Option.map(
				line =>
					({
						attributes: Option.none(),
						body: Option.some({stringValue: line.message}),
						observedTimeUnixNano: Option.none(),
						severityNumber: Option.some(severityOf(line.command)),
						severityText: Option.none(),
						spanId: Option.some(line.spanId),
						timeUnixNano: Option.some(line.nanos),
						traceId: Option.some(traceId)
					}) satisfies ExportedLog
			)
		)
}

function warns(record: ExportedLog) {
	return Option.exists(record.severityNumber, severity => severity >= 13)
}

// The records a job's log keeps, as they are read: a failed job keeps every line; a successful one keeps runner warnings and errors, and the last ten lines of each of its own steps, which hold their test, lint or build summary.
export function jobRecords<E, R>(event: WorkflowJob, lines: Stream.Stream<string, E, R>) {
	const failed = failedConclusion(event.workflow_job.conclusion)
	const own = pipe(
		stepsOf(event.workflow_job),
		Array.filter(step => Option.isNone(String.match(ACTION_STEP)(step.name))),
		Array.map(step => stepSpanId(event.workflow_job.id, step.number))
	)
	return pipe(
		Stream.suspend(() => Stream.filterMap(lines, Filter.fromPredicateOption(lineReader(event)))),
		Stream.map(Option.some),
		// The closing none arrives only when the log ended cleanly: a download cut short emits no step's last lines, which its retry would store again in another batch.
		Stream.concat(Stream.make(Option.none<ExportedLog>())),
		Stream.mapAccum(
			() => HashMap.empty<string, readonly ExportedLog[]>(),
			(tails, line) =>
				Option.match(line, {
					// A warning among a step's last lines was kept when it was read.
					onNone: () =>
						[
							tails,
							pipe(
								HashMap.values(tails),
								Array.fromIterable,
								Array.flatten,
								Array.filter(record => !warns(record))
							)
						] as const,
					onSome: record => {
						const kept = Array.filter([record], () => failed || warns(record))
						if (failed) return [tails, kept] as const
						return pipe(
							record.spanId,
							Option.filter(span => Array.contains(own, span)),
							Option.match({
								onNone: () => [tails, kept] as const,
								onSome: span =>
									[
										HashMap.set(
											tails,
											span,
											pipe(
												tails,
												HashMap.get(span),
												Option.getOrElse(Array.empty<ExportedLog>),
												Array.takeRight(9),
												Array.append(record)
											)
										),
										kept
									] as const
							})
						)
					}
				})
		)
	)
}

// Some of a job's log records as one export under its repository; the batch is the export's place in the log.
export function jobLogs(event: WorkflowJob, records: readonly ExportedLog[], batch: number): LogGroup {
	return {
		records,
		resource: Option.some({
			attributes: Option.some([
				text('service.name', event.repository.full_name),
				text('scope.runtime', 'ci'),
				text('github.log_batch', `${batch}`)
			])
		})
	}
}

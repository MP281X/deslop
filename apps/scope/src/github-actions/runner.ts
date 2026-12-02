import {Array, Boolean, DateTime, Duration, Function, Match, Number, Option, String, pipe} from 'effect'

import type {WorkflowJob, WorkflowStepNumber} from './contract.ts'
import {jobSpanId, stepSpanId, stepsOf, traceIdOf} from './spans.ts'

import type {ExportedLog} from '#ingestion/contract.ts'
import type {SpanId} from '#telemetry/contract.ts'

// A log line as GitHub writes it: an ISO time, then the runner's message.
const LOG_LINE = /^(\d{4}-\d{2}-\d{2}T\S+Z) (.*)$/u
// A runner command such as `##[error]` or `[command]`; group and action markers only divide the page.
const LOG_COMMAND =
	/^(?:##)?\[(command|debug|error|group|endgroup|notice|section|start-action|end-action|warning)(?: [^\]]*)?\](.*)$/u
const ACTION_HEADER = /^Run (?:\.\/|docker:\/\/|[^\s/]+\/[^\s@]+@)/u
// oxlint-disable-next-line eslint/no-control-regex -- ANSI escapes start with the ESC control character.
const ANSI = /\u001B\[[0-9;]*m/gu

function stepBoundary(name: string) {
	if (name === 'Complete job') return 'complete'
	if (name === 'Set up job') return 'none'
	if (String.startsWith(name, 'Post ')) return 'post'
	return 'run'
}

type StepWindow = {
	readonly boundary: ReturnType<typeof stepBoundary>
	readonly end: number
	readonly number: WorkflowStepNumber
	readonly spanId: SpanId
	readonly start: number
}

// One runner line as a log record, with reported times used where no runner header identifies the step.
export function lineReader(event: WorkflowJob) {
	const traceId = traceIdOf(event.workflow_job.run_id, event.workflow_job.run_attempt)
	const successful = Option.contains(event.workflow_job.conclusion, 'success')
	const steps = pipe(
		stepsOf(event.workflow_job),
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
					spanId: stepSpanId(event.workflow_job.id, step.number),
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
	const jobSpan = jobSpanId(event.workflow_job.id)
	const spanIdOf = Option.match({onNone: () => jobSpan, onSome: (step: StepWindow) => step.spanId})
	function nextStep(boundary: StepWindow['boundary'], second: number) {
		const number = Option.match(seen.active, {onNone: Function.constant(0), onSome: step => step.number})
		return Array.findFirst(steps, step => step.number > number && step.start === second && step.boundary === boundary)
	}

	return (raw: string) =>
		pipe(
			raw,
			String.trim,
			String.match(LOG_LINE),
			Option.flatMap(match => {
				const fraction = pipe(
					match[1] ?? '',
					String.match(/\.(\d{1,9})Z$/u),
					Option.flatMap(digits => Option.fromUndefinedOr(digits[1])),
					Option.getOrElse(Function.constant('')),
					String.padEnd(9, '0')
				)

				const rawMessage = match[2] ?? ''
				const message = String.replaceAll(rawMessage, ANSI, '')
				return Option.map(DateTime.make(match[1] ?? ''), date => ({
					...pipe(
						message,
						String.match(LOG_COMMAND),
						Option.match({
							onNone: () => ({command: '', message}),
							onSome: command => ({command: command[1] ?? '', message: command[2] ?? ''})
						})
					),
					nanos: Duration.nanos(
						BigInt(Math.floor(DateTime.toEpochMillis(date) / 1000)) * 1_000_000_000n + BigInt(fraction)
					),
					script: String.startsWith(rawMessage, '\u001B[36;1m'),
					time: date
				}))
			}),
			Option.map(line => {
				const time = DateTime.toEpochMillis(line.time)
				function within(step: StepWindow) {
					return time >= step.start && time <= step.end
				}
				const exact = Array.findFirst(steps, within)
				if (!successful) return {...line, spanId: spanIdOf(exact)}
				const second = Math.floor(time / 1000) * 1000
				// The runner prints scripts in cyan and action arguments under a with: or env: header.
				seen.active = Option.orElse(
					pipe(
						seen.pending,
						Option.filter(
							pending =>
								(line.script && pending.title === `Run ${String.trim(line.message)}`) ||
								(Option.isSome(String.match(pending.title, ACTION_HEADER)) &&
									(line.message === 'with:' || line.message === 'env:' || line.command === 'endgroup'))
						),
						Option.map(pending => pending.step)
					),
					() => seen.active
				)
				if (!line.script || String.trim(line.message) !== '') seen.pending = Option.none()
				if (line.command === 'group' && String.startsWith(line.message, 'Run ')) {
					seen.pending = Option.map(nextStep('run', second), step => ({step, title: line.message}))
				}
				const post = line.command === '' && line.message === 'Post job cleanup.'
				const complete =
					(line.command === 'debug' && line.message === 'Starting: Complete job') ||
					(line.command === '' &&
						Array.contains(
							[
								'Evaluate and set job outputs',
								'Evaluate and set environment url',
								'Uploading runner diagnostic logs',
								'Cleaning up orphan processes'
							],
							line.message
						))

				// A runner can begin cleanup without a corresponding step in the job's metadata.
				if (
					complete &&
					Option.isNone(seen.cleanup) &&
					Option.exists(final, step => step.boundary === 'run' && step.end === second)
				) {
					seen.cleanup = Option.some(line.nanos)
				}
				if (Option.exists(seen.cleanup, at => Duration.isGreaterThanOrEqualTo(line.nanos, at))) {
					return {...line, spanId: jobSpan}
				}
				if (complete || post) {
					seen.active = Option.orElse(
						nextStep(
							Boolean.match(post, {
								onFalse: Function.constant('complete' as const),
								onTrue: Function.constant('post' as const)
							}),
							second
						),
						() => seen.active
					)
				}
				// A completion reported to whole seconds includes that second.
				function inCompletionSecond(step: StepWindow) {
					return step.end === second && time >= step.start
				}
				return {
					...line,
					spanId: pipe(
						seen.active,
						Option.filter(step => within(step) || inCompletionSecond(step)),
						Option.orElse(() => exact),
						Option.orElse(() => Array.findLast(steps, inCompletionSecond)),
						spanIdOf
					)
				}
			}),
			Option.filter(
				line => String.trim(line.message) !== '' && line.command !== 'group' && line.command !== 'endgroup'
			),
			Option.map(
				line =>
					({
						attributes: Option.none(),
						body: Option.some({stringValue: line.message}),
						observedTimeUnixNano: Option.none(),
						severityNumber: Option.some(
							pipe(
								Match.value(line.command),
								Match.when('error', Function.constant(17)),
								Match.when('warning', Function.constant(13)),
								Match.orElse(Function.constant(9))
							)
						),
						severityText: Option.none(),
						spanId: Option.some(line.spanId),
						timeUnixNano: Option.some(line.nanos),
						traceId: Option.some(traceId)
					}) satisfies ExportedLog
			)
		)
}

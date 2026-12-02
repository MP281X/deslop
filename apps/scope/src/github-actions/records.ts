import {Array, Filter, Function, HashMap, Option, Stream, String, pipe} from 'effect'

import type {WorkflowJob} from './contract.ts'
import {lineReader} from './runner.ts'
import {failedConclusion, stepSpanId, stepsOf, text} from './spans.ts'

import type {ExportedLog} from '#ingestion/contract.ts'
import type {LogGroup} from '#ingestion/otlp.ts'

// A runner line past this many characters is cut, so a line that never ends holds no more of the log in memory.
const LINE_LIMIT = 64 * 1024
// A step an action runs rather than the workflow's own command: its output is setup, checkout or cleanup chatter.
const ACTION_STEP = /^(?:Run actions\/|Run \.\/|Post |Set up job$|Complete job$)/u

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

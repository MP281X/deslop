import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Function, Option, Result, Schema, Stream, String, pipe} from 'effect'

import {WorkflowJob, WorkflowStepNumber} from './contract.ts'
import {jobRecords, logLines} from './records.ts'

const NESTED_GROUP = [
	'2026-11-18T10:00:10.0000001Z ##[group]Build outputs',
	'2026-11-18T10:00:10.0000002Z ##[group]Run generators',
	'2026-11-18T10:00:10.0000003Z generators done',
	'2026-11-18T10:00:10.0000004Z ##[endgroup]',
	'2026-11-18T10:00:10.0000005Z ##[endgroup]'
]

const JOB = Schema.decodeSync(WorkflowJob)({
	action: 'completed',
	repository: {full_name: 'MP281X/deslop'},
	workflow_job: {
		completed_at: '2026-11-18T10:00:20Z',
		conclusion: 'failure',
		created_at: '2026-11-18T09:59:58Z',
		html_url: 'https://github.com/MP281X/deslop/actions/runs/1/job/2',
		id: 2,
		name: 'Check',
		run_attempt: 1,
		run_id: 1,
		runner_name: 'runner',
		started_at: '2026-11-18T10:00:00Z',
		steps: [
			{
				completed_at: '2026-11-18T10:00:09Z',
				conclusion: 'failure',
				name: 'Build',
				number: 1,
				started_at: '2026-11-18T10:00:00Z'
			},
			{
				completed_at: '2026-11-18T10:00:19Z',
				conclusion: 'success',
				name: 'Test',
				number: 2,
				started_at: '2026-11-18T10:00:10Z'
			}
		]
	}
})

function records(log: string, job: WorkflowJob = JOB) {
	return Effect.map(Stream.runCollect(jobRecords(job, logLines(Stream.make(log)))), Array.fromIterable)
}

function at(seconds: string) {
	return Option.some(DateTime.makeUnsafe(`2026-11-18T10:00:${seconds}Z`))
}

it.effect(
	'puts a line on the step whose time holds it, even when it was written after a later step',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			Array.map(
				yield* records(
					Array.join(
						[
							'2026-11-18T10:00:01.0000000Z compiling',
							'2026-11-18T10:00:11.0000000Z testing',
							'2026-11-18T10:00:08.0000000Z ##[error]build failed',
							'2026-11-18T10:00:19.5000000Z job cleanup'
						],
						'\n'
					)
				),
				record => Option.getOrThrow(record.spanId)
			),
			['3000000000002001', '3000000000002002', '3000000000002001', '2000000000000002']
		)
	})
)

it.effect(
	'keeps the runner time finer than a millisecond',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			Array.map(
				yield* records(Array.join(['2026-11-18T10:00:01.0000001Z first', '2026-11-18T10:00:01.0000002Z second'], '\n')),
				record => Duration.toNanosUnsafe(Option.getOrThrow(record.timeUnixNano)) % 1_000_000n
			),
			[100n, 200n]
		)
	})
)

it.effect(
	'reads lines across chunks and cuts one that never ends',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			Array.map(
				Array.fromIterable(
					yield* Stream.runCollect(logLines(Stream.make('first\nsec', 'ond\n', String.repeat(70_000)('x'), 'y')))
				),
				line => line.length
			),
			[5, 6, 65_536]
		)
	})
)

it.effect(
	'leaves no half line when the download is cut mid-line',
	Effect.fnUntraced(function* () {
		const read = yield* pipe(
			Stream.make('first\nsec'),
			Stream.concat(Stream.fail('cut')),
			logLines,
			Stream.result,
			Stream.runCollect
		)
		assert.deepStrictEqual(Array.map(Array.fromIterable(read), Result.getOrElse(Function.identity)), ['first', 'cut'])
	})
)

it.effect(
	"keeps a successful job's warnings and the last ten lines of its own steps",
	Effect.fnUntraced(function* () {
		const passed = {
			...JOB,
			workflow_job: {
				...JOB.workflow_job,
				conclusion: Option.some('success'),
				steps: Array.map(JOB.workflow_job.steps, step => ({...step, conclusion: Option.some('success')}))
			}
		}
		const lines = [
			'2026-11-18T10:00:01.0000000Z ##[warning]deprecated',
			...Array.makeBy(12, index => `2026-11-18T10:00:0${Math.floor(index / 4) + 2}.${index}000000Z line ${index}`),
			'2026-11-18T10:00:19.9999999Z test summary',
			'2026-11-18T10:00:20.0000000Z job cleanup'
		]
		assert.deepStrictEqual(
			Array.map(yield* records(Array.join(lines, '\n'), passed), record => record.body),
			Array.map(['deprecated', ...Array.makeBy(10, index => `line ${index + 2}`), 'test summary'], line =>
				Option.some({stringValue: line})
			)
		)
	})
)

it.effect.each([
	{group: 'nested Run', lines: NESTED_GROUP},
	{group: 'top-level Run', lines: pipe(NESTED_GROUP, Array.drop(1), Array.take(3))},
	{group: 'unclosed', lines: Array.take(NESTED_GROUP, 3)}
])(
	'separates steps in the same second after a $group output group',
	Effect.fnUntraced(function* (input) {
		const success = Option.some('success')
		const passed = {
			...JOB,
			workflow_job: {
				...JOB.workflow_job,
				conclusion: success,
				steps: [
					{
						completed_at: at('10'),
						conclusion: success,
						name: 'Build',
						number: WorkflowStepNumber.make(1),
						started_at: at('00')
					},
					{
						completed_at: at('19'),
						conclusion: success,
						name: 'Test',
						number: WorkflowStepNumber.make(2),
						started_at: at('10')
					},
					{
						completed_at: at('20'),
						conclusion: success,
						name: 'Post Run actions/cache',
						number: WorkflowStepNumber.make(3),
						started_at: at('19')
					}
				]
			}
		}
		const read = yield* records(
			Array.join(
				[
					'2026-11-18T10:00:00.1000000Z ##[group]Run vp run build',
					'2026-11-18T10:00:00.1000001Z \u001B[36;1mvp run build\u001B[0m',
					'2026-11-18T10:00:00.1000002Z shell: /usr/bin/bash -e {0}',
					'2026-11-18T10:00:00.1000003Z ##[endgroup]',
					...input.lines,
					'2026-11-18T10:00:10.0000006Z build summary',
					'2026-11-18T10:00:10.0000007Z ##[group]Run vp run test',
					'2026-11-18T10:00:10.0000008Z \u001B[36;1mvp run test\u001B[0m',
					'2026-11-18T10:00:10.0000009Z shell: /usr/bin/bash -e {0}',
					'2026-11-18T10:00:10.0000010Z ##[endgroup]',
					'2026-11-18T10:00:10.0000011Z testing',
					'2026-11-18T10:00:19.1000000Z test summary',
					'2026-11-18T10:00:19.2000000Z Post job cleanup.',
					'2026-11-18T10:00:19.3000000Z cleaned up'
				],
				'\n'
			),
			passed
		)
		assert.deepStrictEqual(
			Array.map(read, record => [Option.getOrThrow(record.spanId), Option.getOrThrow(record.body)['stringValue']]),
			[
				['3000000000002001', 'vp run build'],
				['3000000000002001', 'shell: /usr/bin/bash -e {0}'],
				['3000000000002001', 'generators done'],
				['3000000000002001', 'build summary'],
				['3000000000002002', 'vp run test'],
				['3000000000002002', 'shell: /usr/bin/bash -e {0}'],
				['3000000000002002', 'testing'],
				['3000000000002002', 'test summary']
			]
		)
	})
)

it.effect(
	"keeps the final step's ten lines when an unlisted runner cleanup begins in the same second",
	Effect.fnUntraced(function* () {
		const success = Option.some('success')
		const passed = {
			...JOB,
			workflow_job: {
				...JOB.workflow_job,
				conclusion: success,
				steps: pipe(
					JOB.workflow_job.steps,
					Array.take(1),
					Array.map(step => ({...step, conclusion: success, name: 'Test'}))
				)
			}
		}
		const summary = Array.makeBy(10, index => `test summary ${index + 1}`)
		const lines = [
			...Array.map(summary, (message, index) => `2026-11-18T10:00:08.${index}000000Z ${message}`),
			'2026-11-18T10:00:09.2000000Z Cleaning up orphan processes',
			'2026-11-18T10:00:09.3000000Z Terminate orphan process'
		]
		assert.deepStrictEqual(
			Array.map(yield* records(Array.join(lines, '\n'), passed), record => record.body),
			Array.map(summary, stringValue => Option.some({stringValue}))
		)
	})
)

it.effect(
	"keeps no step's last lines from a download that was cut, so its retry stores them once",
	Effect.fnUntraced(function* () {
		const passed = {
			...JOB,
			workflow_job: {
				...JOB.workflow_job,
				conclusion: Option.some('success'),
				steps: Array.map(JOB.workflow_job.steps, step => ({...step, conclusion: Option.some('success')}))
			}
		}
		const read = yield* pipe(
			Stream.make('2026-11-18T10:00:01.0000000Z ##[warning]deprecated\n2026-11-18T10:00:02.0000000Z line\n'),
			Stream.concat(Stream.fail('cut')),
			logLines,
			lines => jobRecords(passed, lines),
			Stream.result,
			Stream.runCollect
		)
		assert.deepStrictEqual(
			Array.map(
				Array.fromIterable(read),
				Result.match({onFailure: Function.identity, onSuccess: record => record.body})
			),
			[Option.some({stringValue: 'deprecated'}), 'cut']
		)
	})
)

import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Deferred,
	Effect,
	FileSystem,
	Layer,
	Option,
	Ref,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {layerDataStore} from '@deslop/runtime/server/store'

import {WorkflowJob, decodeWorkflowEvent} from './contract.ts'
import {GitHubActions, GitHubLogs} from './server.ts'

import {Ingestion} from '#ingestion/server.ts'
import {DiagnosticRead, LogId, SpanId, TraceId} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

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
			}
		]
	}
})

const TRACE = TraceId.make('00000000000000000000000100000001')
const STEP = {spanId: SpanId.make('3000000000002001'), traceId: TRACE}

function firstStepLogs(telemetry: typeof Telemetry.Service) {
	return pipe(
		telemetry.watchDiagnostic({after: Option.none(), id: TRACE, span: Option.some(STEP)}),
		Stream.filter(DiagnosticRead.isAnyOf(['Present'])),
		Stream.filter(page => Array.isReadonlyArrayNonEmpty(page.logs)),
		Stream.runHead
	)
}

// GitHub as the worker meets it: every log request is counted, then answered with what `answer` gives.
function gitHub(requests: Ref.Ref<number>, answer: Effect.Effect<string>) {
	return Layer.mock(GitHubLogs, {
		read: Option.some(() =>
			pipe(
				Ref.update(requests, count => count + 1),
				Effect.andThen(answer),
				Stream.fromEffect
			)
		)
	})
}

// One run of the server on `directory`, its database kept between runs.
function server(directory: string, logs: Layer.Layer<GitHubLogs>) {
	return pipe(
		GitHubActions.layer,
		Layer.provideMerge(Ingestion.layer),
		Layer.provideMerge(Telemetry.layer),
		Layer.provideMerge(layerDataStore(directory)),
		Layer.provide(logs),
		Layer.provide(NodeCrypto.layer),
		Layer.provide(NodeServices.layer)
	)
}

// Real time and files: the worker and the trace reader wait on the clock, and a restart reopens the database the last run wrote.
it.layer(NodeServices.layer, {excludeTestServices: true})(test =>
	test.effect(
		'keeps a requested log across a restart and fetches it once however often the job is delivered',
		Effect.fnUntraced(function* () {
			const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const requests = yield* Ref.make(0)
			const asked = yield* Deferred.make<void>()
			// The first run stores the job and starts its fetch, then stops before GitHub answers.
			yield* Effect.scoped(
				Effect.gen(function* () {
					const context = yield* Layer.build(
						server(directory, gitHub(requests, Effect.andThen(Deferred.succeed(asked, undefined), Effect.never)))
					)
					const github = Context.get(context, GitHubActions)
					yield* github.ingestJob(JOB)
					yield* github.ingestJob(JOB)
					yield* Deferred.await(asked)
				})
			)
			assert.strictEqual(yield* Ref.get(requests), 1)
			// The next run on the same data claims the fetch at start and stores the log under the job's step.
			const tree = yield* Effect.scoped(
				Effect.gen(function* () {
					const context = yield* Layer.build(
						server(directory, gitHub(requests, Effect.succeed('2026-11-18T10:00:08.0000000Z ##[error]build failed\n')))
					)
					return yield* firstStepLogs(Context.get(context, Telemetry))
				})
			)
			assert.deepStrictEqual(
				Option.map(tree, page => Array.map(page.logs, log => log.message)),
				Option.some(['build failed'])
			)
			assert.strictEqual(yield* Ref.get(requests), 2)
		})
	)
)

it.layer(NodeServices.layer, {excludeTestServices: true})(test =>
	test.effect(
		'keeps every repeated line of a failed job log across its batches',
		Effect.fnUntraced(function* () {
			const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const requests = yield* Ref.make(0)
			const total = yield* Effect.scoped(
				Effect.gen(function* () {
					const context = yield* Layer.build(
						server(
							directory,
							gitHub(
								requests,
								Effect.succeed(
									`${String.repeat(501)(
										'2026-11-18T10:00:08.0000000Z ##[error]again\n'
									)}2026-11-18T10:00:08.1000000Z ##[error]last batch\n`
								)
							)
						)
					)
					yield* Context.get(context, GitHubActions).ingestJob(JOB)
					const telemetry = Context.get(context, Telemetry)
					// The sentinel's timestamp lets the observer wait for the last batch, independent of the order of the tied rows.
					yield* pipe(
						telemetry.watchDiagnostic({
							after: Option.some({
								id: LogId.make(9_007_199_254_740_991),
								time: DateTime.makeUnsafe('2026-11-18T10:00:08Z')
							}),
							id: TRACE,
							span: Option.some(STEP)
						}),
						Stream.filter(DiagnosticRead.isAnyOf(['Present'])),
						Stream.filter(page => Array.some(page.logs, log => log.message === 'last batch')),
						Stream.runHead
					)
					return Array.countBy(
						(yield* telemetry.readLogs([TRACE], Option.some(STEP), Option.none(), 1000, false)).logs,
						log => log.message === 'again'
					)
				})
			)
			assert.strictEqual(total, 501)
		})
	)
)

it.effect(
	'decodes workflow payload timestamps once and treats other signed events as pings',
	Effect.fnUntraced(function* () {
		const event = Option.getOrThrow(
			yield* decodeWorkflowEvent(yield* Schema.encodeEffect(Schema.fromJsonString(WorkflowJob))(JOB), 'workflow_job')
		)
		assert.strictEqual(event._tag, 'workflow_job')
		assert.deepStrictEqual(event.value, JOB)
		assert.isTrue(Option.isNone(yield* decodeWorkflowEvent('ignored', 'ping')))
		assert.strictEqual(
			(yield* Effect.flip(decodeWorkflowEvent('{"workflow_run": {}}', 'workflow_run')))._tag,
			'WorkflowEventError'
		)
	})
)

it.effect(
	'fails webhook decoding when a run id cannot form a trace id',
	Effect.fnUntraced(function* () {
		const job = yield* Schema.encodeEffect(WorkflowJob)(JOB)
		const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
			...job,
			workflow_job: {...job.workflow_job, run_id: -1}
		})
		assert.strictEqual((yield* Effect.flip(decodeWorkflowEvent(text, 'workflow_job')))._tag, 'WorkflowEventError')
	})
)

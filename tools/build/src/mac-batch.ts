import {
	Array,
	Cause,
	Config,
	Console,
	Duration,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Function,
	Option,
	Path,
	Predicate,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {
	Build,
	ReleaseError,
	appendTo,
	capture,
	receiptBlocker,
	repositoryRoot,
	testflightArtifact
} from './release-steps.ts'

// Sourcing sees no arguments, so simulator.sh only defines its functions.
const SOURCE_SCRIPTS =
	'call=("$@"); set --; source "${DESLOP_ROOT:-.}/.github/iphone.sh"; source "${DESLOP_ROOT:-.}/.github/simulator.sh"'

// One Mac works through every app a run needs: an app's failure, timeout or skip leaves the others to finish.

export type Outcome = typeof Outcome.Type
export const Outcome = Schema.TaggedUnion({
	Done: {app: Schema.String},
	Failed: {app: Schema.String, message: Schema.String, stage: Schema.String},
	Skipped: {app: Schema.String, reason: Schema.String}
})

// A stage fails with anything that carries a message: the app's outcome reports it.
export type Failure = {readonly message: string}

export type Stage<B, R> = {
	readonly limit: Duration.Input
	readonly name: string
	readonly run: (build: B) => Effect.Effect<void, Failure, R>
}

export type Batch<B, R> = {
	// Mac-bound: one app at a time.
	readonly build: Stage<B, R>
	// Network-bound: overlaps the next app's build, up to `finishers` at once.
	readonly finish: Option.Option<Stage<B, R>>
	readonly finishers: number
	// Why the build is no longer needed, read just before the app's turn.
	readonly recheck: (build: B) => Effect.Effect<Option.Option<string>, Failure, R>
}

function failureMessage(cause: Cause.Cause<Failure>) {
	return Option.match(Cause.findErrorOption(cause), {onNone: () => Cause.pretty(cause), onSome: Struct.get('message')})
}

// A stage's failure, defect or timeout becomes the app's outcome instead of the batch's.
function attempt<B extends {readonly app: string}, R>(stage: Stage<B, R>, build: B) {
	return pipe(
		stage.run(build),
		Effect.timeoutOrElse({
			duration: stage.limit,
			orElse: () =>
				Effect.fail(
					ReleaseError.make({message: `timed out after ${Duration.format(Duration.fromInputUnsafe(stage.limit))}`})
				)
		}),
		Effect.matchCause({
			onFailure: cause =>
				Outcome.cases.Failed.make({app: build.app, message: failureMessage(cause), stage: stage.name}),
			onSuccess: () => Outcome.cases.Done.make({app: build.app})
		})
	)
}

export const runBatch = Effect.fn('MacBatch.runBatch')(function* <B extends {readonly app: string}, R>(
	builds: readonly B[],
	batch: Batch<B, R>
) {
	const finishing = yield* Semaphore.make(batch.finishers)
	const pending = yield* Effect.forEach(
		builds,
		Effect.fnUntraced(function* (build) {
			const reason = yield* Effect.exit(batch.recheck(build))
			if (Exit.isFailure(reason)) {
				return Outcome.cases.Failed.make({app: build.app, message: failureMessage(reason.cause), stage: 'Recheck'})
			}
			if (Option.isSome(reason.value)) {
				return Outcome.cases.Skipped.make({app: build.app, reason: reason.value.value})
			}
			const built = yield* attempt(batch.build, build)
			if (!Predicate.isTagged(built, 'Done') || Option.isNone(batch.finish)) return built
			return yield* Effect.forkScoped(finishing.withPermits(1)(attempt(batch.finish.value, build)))
		}),
		{concurrency: 1}
	)
	return yield* Effect.forEach(pending, item => (Fiber.isFiber(item) ? Fiber.join(item) : Effect.succeed(item)), {
		concurrency: 1
	})
}, Effect.scoped)

// Every app's line in the summary; any failure fails the step once all apps are done.
export const report = Effect.fn('MacBatch.report')(function* (outcomes: readonly Outcome[], done: string) {
	for (const outcome of outcomes) {
		yield* Outcome.match(outcome, {
			Done: entry => appendTo('GITHUB_STEP_SUMMARY', `- ${entry.app} ${done}`),
			Failed: entry =>
				Effect.andThen(
					appendTo('GITHUB_STEP_SUMMARY', `- ${entry.app} failed at ${entry.stage}: ${entry.message}`),
					Console.log(`::error::${entry.app} failed at ${entry.stage}: ${entry.message}`)
				),
			Skipped: entry => appendTo('GITHUB_STEP_SUMMARY', `- ${entry.app} ${entry.reason}; skipped`)
		})
	}
	const failed = pipe(outcomes, Array.filter(Outcome.isAnyOf(['Failed'])), Array.map(Struct.get('app')))
	if (Array.isArrayNonEmpty(failed)) {
		return yield* ReleaseError.make({
			message: `${failed.length} of ${outcomes.length} apps failed: ${Array.join(failed, ', ')}`
		})
	}
})

// A function from .github/iphone.sh or .github/simulator.sh, run from the app's folder; a log sends its output to a file.
const shell = Effect.fnUntraced(function* (
	app: string,
	command: readonly [string, ...string[]],
	log: Option.Option<string>
) {
	const root = yield* repositoryRoot
	const cwd = (yield* Path.Path).join(root, 'apps', app)
	const code = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.exitCode(
			ChildProcess.make(
				'bash',
				[
					'-eo',
					'pipefail',
					'-c',
					`${SOURCE_SCRIPTS}; "\${call[@]}"${Option.match(log, {onNone: Function.constant(''), onSome: Function.constant(' > "$DESLOP_LOG" 2>&1')})}`,
					'bash',
					...command
				],
				{
					cwd,
					env: {DESLOP_LOG: Option.getOrElse(log, Function.constant('')), DESLOP_ROOT: root},
					extendEnv: true,
					forceKillAfter: '10 seconds',
					stderr: 'inherit',
					stdout: 'inherit'
				}
			)
		)
	)
	if (code !== 0) return yield* ReleaseError.make({message: `${command[0]} exited with ${code}`})
})

// A log written beside the next build, shown as one group once its stage ends.
const showLog = Effect.fnUntraced(function* (title: string, file: string) {
	const text = yield* Effect.option(FileSystem.FileSystem.use(fs => fs.readFileString(file)))
	yield* Console.log(`::group::${title}\n${Option.getOrElse(text, Function.constant('(no log)'))}\n::endgroup::`)
})

function buildsFrom<S extends Schema.Top>(schema: S) {
	return Effect.flatMap(Config.String('BUILDS'), Schema.decodeEffect(Schema.fromJsonString(Schema.Array(schema))))
}

// TestFlight

export class Receipt extends Schema.Class<Receipt, {readonly brand: unique symbol}>('build/Receipt')({
	app: Schema.String,
	build: Schema.String,
	commit: Schema.String,
	fingerprint: Schema.String,
	version: Schema.String
}) {}

// Apple's acceptance, recorded the moment the upload ends so a cancelled job still keeps it.
const writeReceipt = Effect.fnUntraced(function* (folder: string, build: Build, release: number, commit: string) {
	const fs = yield* FileSystem.FileSystem
	yield* fs.makeDirectory(folder, {recursive: true})
	const receipt = yield* Schema.encodeEffect(Schema.fromJsonString(Receipt))(
		Receipt.make({
			app: build.app,
			build: `${release}`,
			commit,
			fingerprint: String.slice(build.artifact, testflightArtifact(build.app, '').length),
			version: `0.1.${release}`
		})
	)
	yield* fs.writeFileString((yield* Path.Path).join(folder, `${build.artifact}.json`), `${receipt}\n`)
})

export const testflight = Effect.gen(function* () {
	const path = yield* Path.Path
	const builds = yield* buildsFrom(Build)
	const repository = yield* Config.String('GITHUB_REPOSITORY')
	const release = yield* Config.Int('RELEASE_NUMBER')
	const commit = yield* Config.String('COMMIT')
	const runnerTemp = yield* Config.String('RUNNER_TEMP')
	function archive(build: Build) {
		return path.join(runnerTemp, `${build.app}.xcarchive`)
	}
	function exportLog(build: Build) {
		return path.join(runnerTemp, `${build.app}-export.log`)
	}
	const outcomes = yield* runBatch(builds, {
		build: {
			limit: '25 minutes',
			name: 'Archive',
			run: build => shell(build.app, ['archive_iphone', archive(build)], Option.none())
		},
		finish: Option.some({
			limit: '20 minutes',
			name: 'Sign and upload',
			run: Effect.fnUntraced(function* (build: Build) {
				yield* Effect.ensuring(
					shell(
						build.app,
						['export_iphone', archive(build), path.join(runnerTemp, `${build.app}-export`)],
						Option.some(exportLog(build))
					),
					showLog(`${build.app}: sign and upload`, exportLog(build))
				)
				yield* writeReceipt(path.join(runnerTemp, 'receipts'), build, release, commit)
			})
		}),
		finishers: 2,
		recheck: build => receiptBlocker(repository, build, release)
	})
	yield* report(outcomes, 'uploaded to TestFlight')
})

// Simulator

export class SimulatorBuild extends Schema.Class<SimulatorBuild, {readonly brand: unique symbol}>(
	'build/SimulatorBuild'
)({app: Schema.String, artifact: Schema.String, javascript: Schema.String, native: Schema.String}) {}

const simulatorSkipReason = Effect.fnUntraced(function* (root: string, build: SimulatorBuild) {
	const result = yield* capture(
		'bash',
		[
			'-eo',
			'pipefail',
			'-c',
			`${SOURCE_SCRIPTS}; "\${call[@]}"`,
			'bash',
			'simulator_skip_reason',
			build.app,
			build.native,
			build.javascript
		],
		root
	)
	if (result.code !== 0) {
		yield* Console.error(result.stderr)
		return yield* ReleaseError.make({message: `simulator_skip_reason exited with ${result.code}`})
	}
	return Option.liftPredicate(String.trim(result.stdout), String.isNonEmpty)
})

// Full builds staged with their bases for the publishing job, unless a newer push, another run or a new base made them unnecessary.
export const simulator = Effect.gen(function* () {
	const root = yield* repositoryRoot
	const builds = yield* buildsFrom(SimulatorBuild)
	const staged = (yield* Path.Path).join(yield* Config.String('RUNNER_TEMP'), 'builds')
	const outcomes = yield* runBatch(builds, {
		build: {
			limit: '30 minutes',
			name: 'Simulator build',
			run: build =>
				shell(build.app, ['stage_simulator_app', build.app, build.native, build.javascript, staged], Option.none())
		},
		finish: Option.none(),
		finishers: 1,
		recheck: build => simulatorSkipReason(root, build)
	})
	yield* report(outcomes, 'built in full')
})

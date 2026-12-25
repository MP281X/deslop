import {Array, Config, Console, Effect, FileSystem, Function, Option, Path, Schema, Semaphore} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {Build, ReleaseError, appendTo, inTestFlight, recordUpload, repositoryRoot} from './release-steps.ts'

// Sourcing sees no arguments, so simulator.sh only defines its functions.
const SOURCE_SCRIPTS =
	// oxlint-disable-next-line eslint/no-template-curly-in-string -- bash fills in DESLOP_ROOT, not JavaScript
	'call=("$@"); set --; source "${DESLOP_ROOT:-.}/.github/iphone.sh"; source "${DESLOP_ROOT:-.}/.github/simulator.sh"'

// Anything that carries a message: the app's line in the summary says it.
export type Failure = {readonly message: string}

export type Steps<B, R> = {
	// What needs the Mac, one app at a time.
	readonly build: (build: B) => Effect.Effect<void, Failure, R>
	readonly done: string
	// What overlaps the next app's build.
	readonly finish: (build: B) => Effect.Effect<void, Failure, R>
	// Whether the build is no longer needed, asked at the app's turn; the answer writes its own summary line.
	readonly held: (build: B) => Effect.Effect<boolean, Failure, R>
}

// An app that failed is named by its own line; its name is what the batch still has to report.
const runApp = Effect.fnUntraced(
	function* <B extends {readonly app: string}, R>(mac: Semaphore.Semaphore, build: B, steps: Steps<B, R>) {
		if (
			yield* mac.withPermits(1)(Effect.tap(steps.held(build), already => (already ? Effect.void : steps.build(build))))
		) {
			return
		}
		yield* steps.finish(build)
		yield* appendTo('GITHUB_STEP_SUMMARY', `- ${build.app} ${steps.done}`)
	},
	(effect, _mac, build) =>
		effect.pipe(
			Effect.tapError(error =>
				Effect.andThen(
					appendTo('GITHUB_STEP_SUMMARY', `- ${build.app} failed: ${error.message}`),
					Console.log(`::error::${build.app} failed: ${error.message}`)
				)
			),
			Effect.mapError(() => build.app)
		)
)

// One Mac works through its share of the apps. An app's failure leaves the others to finish, and fails the step once all are done.
export const runBatch = Effect.fn('MacBatch.runBatch')(function* <B extends {readonly app: string}, R>(
	builds: readonly B[],
	steps: Steps<B, R>
) {
	const mac = yield* Semaphore.make(1)
	const [, failed] = yield* Effect.partition(builds, build => runApp(mac, build, steps), {concurrency: 'unbounded'})
	if (Array.isArrayNonEmpty(failed)) {
		return yield* ReleaseError.make({
			message: `${failed.length} of ${builds.length} apps failed: ${Array.join(failed, ', ')}`
		})
	}
})

// A function from .github/iphone.sh or .github/simulator.sh, run from the app's folder; a log sends its output to a file.
const shell = Effect.fnUntraced(function* (
	app: string,
	command: readonly [string, ...string[]],
	minutes: number,
	log: Option.Option<string>
) {
	const root = yield* repositoryRoot
	const cwd = (yield* Path.Path).join(root, 'apps', app)
	const code = yield* Effect.timeoutOrElse(
		ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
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
		),
		{
			duration: `${minutes} minutes`,
			orElse: () => ReleaseError.make({message: `${command[0]} took over ${minutes} minutes`})
		}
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

export const testflight = Effect.gen(function* () {
	const path = yield* Path.Path
	const runner = yield* Config.String('RUNNER_TEMP')
	yield* runBatch(yield* buildsFrom(Build), {
		build: build =>
			shell(build.app, ['archive_iphone', path.join(runner, `${build.app}.xcarchive`)], 25, Option.none()),
		done: 'in TestFlight',
		finish: build => {
			const log = path.join(runner, `${build.app}-export.log`)
			return shell(
				build.app,
				['export_iphone', path.join(runner, `${build.app}.xcarchive`), path.join(runner, `${build.app}-export`)],
				20,
				Option.some(log)
			).pipe(Effect.ensuring(showLog(`${build.app}: sign and upload`, log)), Effect.andThen(recordUpload(build)))
		},
		// This run waited on the TestFlight lock, so another may have uploaded this build or a newer one meanwhile.
		held: inTestFlight
	})
})

export class SimulatorBuild extends Schema.Class<SimulatorBuild, {readonly brand: unique symbol}>(
	'build/SimulatorBuild'
)({app: Schema.String, javascript: Schema.String, native: Schema.String}) {}

// Only completed and verified bases reach the batch upload.
export const simulator = Effect.gen(function* () {
	const staged = (yield* Path.Path).join(yield* Config.String('RUNNER_TEMP'), 'builds')
	yield* runBatch(yield* buildsFrom(SimulatorBuild), {
		build: build =>
			shell(build.app, ['stage_simulator_app', build.app, build.native, build.javascript, staged], 30, Option.none()),
		done: 'ready for Simulator reuse',
		finish: () => Effect.void,
		held: () => Effect.succeed(false)
	})
})

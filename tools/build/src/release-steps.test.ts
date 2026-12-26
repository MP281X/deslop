import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Data,
	DateTime,
	Duration,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	Predicate,
	Ref,
	Schema,
	Sink,
	Stream,
	String
} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {
	Build,
	MAC_RUNNERS,
	ReleaseError,
	Uploads,
	inTestFlight,
	missingPackage,
	publish,
	publishTarball,
	readRegistry,
	released,
	shareBuilds
} from './release-steps.ts'

const TLOG: Reply = {code: 1, stderr: 'npm error code TLOG_CREATE_ENTRY_ERROR', stdout: ''}
const NOT_FOUND: Reply = {code: 1, stderr: 'npm error code E404', stdout: ''}

type Reply = {readonly code: number; readonly stderr: string; readonly stdout: string}

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

// npm answers from a script in order; each call is logged by its command line.
const scripted = Effect.fnUntraced(function* (replies: readonly Reply[]) {
	const calls = yield* Ref.make(Array.empty<string>())
	const remaining = yield* Ref.make(replies)
	return {
		calls,
		spawner: ChildProcessSpawner.make(
			Effect.fnUntraced(function* (command) {
				if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
				yield* Ref.update(
					calls,
					Array.append(Array.join([command.command, ...Array.filter(command.args, Predicate.isString)], ' '))
				)
				const reply = Option.getOrThrow(Array.head(yield* Ref.get(remaining)))
				yield* Ref.update(remaining, Array.drop(1))
				return ChildProcessSpawner.makeHandle({
					all: Stream.empty,
					exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(reply.code)),
					exitStatus: Effect.succeed(Status.Exited({code: ChildProcessSpawner.ExitCode(reply.code)})),
					getInputFd: Function.constant(Sink.drain),
					getOutputFd: Function.constant(Stream.empty),
					isRunning: Effect.succeed(false),
					kill: () => Effect.void,
					pid: ChildProcessSpawner.ProcessId(42),
					stderr: Stream.encodeText(Stream.make(reply.stderr)),
					stdin: Sink.drain,
					stdout: Stream.encodeText(Stream.make(reply.stdout)),
					unref: Effect.succeed(Effect.void)
				})
			})
		)
	}
})

it('skips a release once a newer one or the same version is out', () => {
	assert.deepStrictEqual(
		Array.map(['0.1.12', '0.1.10', '0.1.9', '0.1.0'], version => released({fingerprint: Option.none(), version}, 10)),
		[true, true, false, false]
	)
})

it('tells a package npm never saw from a registry that did not answer', () => {
	assert.isTrue(missingPackage(NOT_FOUND))
	assert.isTrue(missingPackage({stderr: '', stdout: '{"error": {"code": "E404"}}'}))
	assert.isFalse(missingPackage({stderr: 'npm error code ETIMEDOUT', stdout: ''}))
})

it.layer(
	Layer.mergeAll(
		Path.layer,
		Layer.succeed(
			FileSystem.FileSystem,
			FileSystem.makeNoop({readFileString: () => Effect.succeed('{"name": "@deslop/stash"}')})
		)
	)
)(test =>
	test.effect(
		'stops at the first unreadable registry state before any publish',
		Effect.fnUntraced(function* () {
			const outage = yield* scripted([{code: 1, stderr: 'npm error code EAI_AGAIN', stdout: ''}])
			const failure = yield* Effect.flip(
				Effect.provideService(
					readRegistry('/repo', 'apps/stash'),
					ChildProcessSpawner.ChildProcessSpawner,
					outage.spawner
				)
			)
			assert.instanceOf(failure, ReleaseError)
			assert.deepStrictEqual(yield* Ref.get(outage.calls), ['npm view @deslop/stash name version fingerprint --json'])
			// Without a version there is nothing to compare against.
			const empty = yield* scripted([{code: 0, stderr: '', stdout: '{"name": "@deslop/stash"}'}])
			assert.isTrue(
				yield* Effect.isFailure(
					Effect.provideService(
						readRegistry('/repo', 'apps/stash'),
						ChildProcessSpawner.ChildProcessSpawner,
						empty.spawner
					)
				)
			)
		})
	)
)

it.layer(
	Layer.mergeAll(
		Path.layer,
		Digest.layerWebCrypto,
		ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_STEP_SUMMARY: '/summary', RELEASE_NUMBER: '10'}))
	)
)(test =>
	test.effect(
		'skips a private app without reading the registry or publishing while publishing the others',
		Effect.fnUntraced(function* () {
			const summary = yield* Ref.make(Array.empty<string>())
			const ok: Reply = {code: 0, stderr: '', stdout: ''}
			const npm = yield* scripted([
				{code: 0, stderr: '', stdout: 'sandbox\nstash\n'},
				{code: 0, stderr: '', stdout: '{"name":"@deslop/lint","version":"0.1.10"}'},
				{code: 0, stderr: '', stdout: '{"name":"@deslop/stash","version":"0.1.9"}'},
				ok,
				ok,
				ok,
				ok,
				ok,
				ok
			])
			const fs = FileSystem.makeNoop({
				makeTempDirectoryScoped: () => Effect.succeed('/tmp/pack'),
				readDirectory: () => Effect.succeed(['stash.tgz']),
				readFile: () => Effect.succeed(new Uint8Array([1])),
				readFileString: file => {
					if (String.endsWith(file, 'apps/sandbox/package.json')) {
						return Effect.succeed('{"name":"@deslop/sandbox","private":true}')
					}
					if (String.endsWith(file, 'apps/stash/package.json')) return Effect.succeed('{"name":"@deslop/stash"}')
					return Effect.succeed('{"name":"@deslop/lint"}')
				},
				writeFileString: (_, line) => Ref.update(summary, Array.append(line))
			})
			yield* publish.pipe(
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, npm.spawner)
			)
			const calls = yield* Ref.get(npm.calls)
			assert.isFalse(Array.some(calls, String.includes('sandbox')))
			assert.isTrue(Array.some(calls, String.startsWith('npm view @deslop/stash ')))
			assert.isTrue(Array.some(calls, String.startsWith('npm publish ')))
			assert.deepStrictEqual(yield* Ref.get(summary), [
				'- @deslop/lint already has 0.1.10\n',
				'- @deslop/sandbox private\n',
				'- @deslop/stash 0.1.10\n'
			])
		})
	)
)

const publishWith = Effect.fnUntraced(function* (replies: readonly Reply[]) {
	const npm = yield* scripted(replies)
	const fiber = yield* publishTarball(
		{directory: '/repo/apps/stash', name: '@deslop/stash', version: '0.1.10'},
		'stash.tgz'
	).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, npm.spawner), Effect.exit, Effect.forkChild)
	yield* TestClock.adjust('15 seconds')
	const exit = yield* Fiber.join(fiber)
	return {calls: yield* Ref.get(npm.calls), exit}
})

it.effect(
	'retries a publish only after a transparency log refusal, and accepts a version npm already holds',
	Effect.fnUntraced(function* () {
		const held = yield* publishWith([TLOG, {code: 0, stderr: '', stdout: '0.1.10\n'}])
		assert.isTrue(Exit.isSuccess(held.exit))
		assert.deepStrictEqual(held.calls, [
			'npm publish --loglevel=warn stash.tgz',
			'npm view @deslop/stash@0.1.10 version'
		])

		const retried = yield* publishWith([TLOG, NOT_FOUND, {code: 0, stderr: '', stdout: '+ @deslop/stash@0.1.10'}])
		assert.isTrue(Exit.isSuccess(retried.exit))
		assert.strictEqual(retried.calls.length, 3)

		const refused = yield* publishWith([{code: 1, stderr: 'npm error code E403', stdout: ''}])
		assert.isTrue(Exit.isFailure(refused.exit))
		assert.strictEqual(refused.calls.length, 1)

		const exhausted = yield* publishWith([TLOG, NOT_FOUND, TLOG, NOT_FOUND, TLOG])
		assert.isTrue(Exit.isFailure(exhausted.exit))
		assert.strictEqual(Array.countBy(exhausted.calls, String.startsWith('npm publish')), 3)
	})
)

it('shares a release round-robin across the Macs, so the busiest archives at most one app more than another', () => {
	const apps = ['deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips']
	assert.deepStrictEqual(shareBuilds(apps, MAC_RUNNERS), [
		['deploy', 'opm', 'scope', 'trips'],
		['gateway', 'portfolio', 'stash']
	])
	assert.deepStrictEqual(shareBuilds(['opm', 'stash'], MAC_RUNNERS), [['opm'], ['stash']])
	assert.deepStrictEqual(shareBuilds([], MAC_RUNNERS), [])
})

// Release 10 asks whether TestFlight holds its build, uploaded this many days before.
const held = Effect.fnUntraced(function* (
	age: number,
	payload: {readonly fingerprint: string; readonly release: number}
) {
	const created_at = DateTime.makeUnsafe(-Duration.toMillis(Duration.days(age)))
	const stdout = yield* Schema.encodeEffect(Uploads)([{created_at, payload}])
	const github = yield* scripted([{code: 0, stderr: '', stdout}])
	return yield* Effect.provideService(
		inTestFlight(Build.make({app: 'stash', fingerprint: 'aaa'})),
		ChildProcessSpawner.ChildProcessSpawner,
		github.spawner
	)
})

it.layer(
	Layer.mergeAll(
		Path.layer,
		FileSystem.layerNoop({writeFileString: () => Effect.void}),
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({
				GITHUB_REPOSITORY: 'owner/repo',
				GITHUB_STEP_SUMMARY: '/summary',
				RELEASE_NUMBER: '10'
			})
		)
	)
)(test =>
	test.effect(
		'uploads an app again only when its newest upload is older and holds something else, or is about to expire',
		Effect.fnUntraced(function* () {
			assert.isTrue(yield* held(84, {fingerprint: 'aaa', release: 9}))
			assert.isFalse(yield* held(85, {fingerprint: 'aaa', release: 9}))
			assert.isFalse(yield* held(1, {fingerprint: 'bbb', release: 9}))
			assert.isTrue(yield* held(1, {fingerprint: 'bbb', release: 11}))
		})
	)
)

import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Data,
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

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Deployments, ReleaseError, Statuses, holds, publish, publishTarball} from './release-steps.ts'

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

function ok(stdout: string) {
	return {code: 0, stderr: '', stdout}
}

// What GitHub answers for the newest deployment, then for how it ended.
const recorded = Effect.fnUntraced(function* (fingerprint: string, release: number, states: readonly string[]) {
	return [
		ok(yield* Schema.encodeEffect(Deployments)([{id: 7, payload: {fingerprint, release}}])),
		ok(yield* Schema.encodeEffect(Statuses)(Array.map(states, state => ({state}))))
	]
})

it.layer(
	Layer.mergeAll(
		Path.layer,
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({
				GITHUB_REPOSITORY: 'owner/repo',
				GITHUB_SHA: 'abc',
				GITHUB_STEP_SUMMARY: '/summary',
				RELEASE_NUMBER: '10'
			})
		)
	)
)(test => {
	test.effect(
		'leaves an app alone only when its newest release succeeded with the same contents, or a newer run owns it',
		Effect.fnUntraced(function* () {
			const held = Effect.fnUntraced(function* (replies: readonly Reply[]) {
				const gh = yield* scripted(replies)
				const answer = yield* holds('npm-stash', 'aaa').pipe(
					Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, gh.spawner),
					Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({writeFileString: () => Effect.void}))
				)
				assert.strictEqual(
					Option.getOrThrow(Array.head(yield* Ref.get(gh.calls))),
					'gh api repos/owner/repo/deployments --method GET -f environment=npm-stash'
				)
				return answer
			})
			assert.isTrue(yield* held(yield* recorded('aaa', 9, ['success'])))
			assert.isTrue(yield* held(yield* recorded('bbb', 11, ['success'])))
			// Something else went out since, as before a revert.
			assert.isFalse(yield* held(yield* recorded('bbb', 9, ['success'])))
			// Cut short, or never released.
			assert.isFalse(yield* held(yield* recorded('aaa', 9, [])))
			assert.isFalse(yield* held(yield* recorded('bbb', 11, [])))
			// A newer run failed after another newer one had released.
			assert.isTrue(
				yield* held([
					ok(
						yield* Schema.encodeEffect(Deployments)([
							{id: 8, payload: {fingerprint: 'ccc', release: 12}},
							{id: 7, payload: {fingerprint: 'bbb', release: 11}}
						])
					),
					ok('[]'),
					ok(yield* Schema.encodeEffect(Statuses)([{state: 'success'}]))
				])
			)
			assert.isFalse(yield* held([ok('[]')]))
			// GitHub did not answer.
			assert.isTrue(Exit.isFailure(yield* Effect.exit(held([{code: 1, stderr: 'HTTP 502', stdout: ''}]))))
		})
	)

	test.effect(
		'publishes only what changed, records it around the publish, and lets no failure keep the others back',
		Effect.fnUntraced(function* () {
			const summary = yield* Ref.make(Array.empty<string>())
			const done = ok('')
			const packed = ok('{"integrity":"aaa"}')
			const cli = yield* scripted([
				ok('broken\nsandbox\nstash\n'),
				// The linter is unchanged.
				packed,
				...(yield* recorded('aaa', 9, ['success'])),
				// This one cannot be packed.
				done,
				done,
				{code: 1, stderr: 'no dist', stdout: ''},
				// Stash holds other contents.
				done,
				done,
				packed,
				...Array.take(yield* recorded('bbb', 9, []), 1),
				done,
				packed,
				ok('8\n'),
				done,
				done
			])
			const fs = FileSystem.makeNoop({
				makeTempDirectoryScoped: () => Effect.succeed('/tmp/pack'),
				readFileString: file =>
					Effect.succeed(
						String.endsWith(file, 'apps/sandbox/package.json')
							? '{"name":"@deslop/sandbox","private":true}'
							: '{"name":"@deslop/stash"}'
					),
				remove: () => Effect.void,
				writeFileString: (_, line) => Ref.update(summary, Array.append(line))
			})
			const failure = yield* publish.pipe(
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, cli.spawner),
				Effect.flip
			)
			assert.instanceOf(failure, ReleaseError)
			assert.deepStrictEqual(Array.takeRight(yield* Ref.get(cli.calls), 6), [
				'gh api repos/owner/repo/deployments --method GET -f environment=npm-stash',
				'npm pkg set version=0.1.10',
				'vp pm pack --json --out /tmp/pack/package.tgz',
				'gh api repos/owner/repo/deployments --jq .id -f ref=abc -f environment=npm-stash -F auto_merge=false -F required_contexts[] -f payload[fingerprint]=aaa -F payload[release]=10',
				'npm publish --loglevel=warn /tmp/pack/package.tgz',
				'gh api repos/owner/repo/deployments/8/statuses --silent -f state=success'
			])
			assert.deepStrictEqual(yield* Ref.get(summary), [
				'- npm-lint unchanged since run 9\n',
				'- @deslop/sandbox private\n',
				'- @deslop/stash 0.1.10\n'
			])
		})
	)
})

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

		const refusal = {code: 1, stderr: 'npm error code E403', stdout: ''}
		const refused = yield* publishWith([refusal, NOT_FOUND])
		assert.isTrue(Exit.isFailure(refused.exit))
		assert.strictEqual(refused.calls.length, 2)

		// A rerun whose first try published and then failed.
		assert.isTrue(Exit.isSuccess((yield* publishWith([refusal, {code: 0, stderr: '', stdout: '0.1.10\n'}])).exit))

		const exhausted = yield* publishWith([TLOG, NOT_FOUND, TLOG, NOT_FOUND, TLOG, NOT_FOUND])
		assert.isTrue(Exit.isFailure(exhausted.exit))
		assert.strictEqual(Array.countBy(exhausted.calls, String.startsWith('npm publish')), 3)
	})
)

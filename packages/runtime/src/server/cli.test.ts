import {assert, it} from '@effect/vitest'

import {Array, Data, Effect, Fiber, Function, Option, Ref, Sink, Stream} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {serveOnTailnet} from './cli.ts'

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

it.effect(
	'an app starts while Tailscale is offline, answers only as this machine, and starts over once it is named',
	Effect.fnUntraced(function* () {
		const online = yield* Ref.make(false)
		const spawner = ChildProcessSpawner.make(() =>
			Effect.map(Ref.get(online), found => {
				const code = ChildProcessSpawner.ExitCode(found ? 0 : 1)
				return ChildProcessSpawner.makeHandle({
					all: Stream.empty,
					exitCode: Effect.succeed(code),
					exitStatus: Effect.succeed(Status.Exited({code})),
					getInputFd: Function.constant(Sink.drain),
					getOutputFd: Function.constant(Stream.empty),
					isRunning: Effect.succeed(false),
					kill: () => Effect.void,
					pid: ChildProcessSpawner.ProcessId(1),
					stderr: Stream.empty,
					stdin: Sink.drain,
					stdout: Stream.encodeText(Stream.make(found ? '{"Self":{"DNSName":"worker.example.ts.net."}}' : '')),
					unref: Effect.succeed(Effect.void)
				})
			})
		)
		const events = yield* Ref.make(Array.empty<string>())
		const running = yield* serveOnTailnet('25102', origins => {
			assert.isTrue(Option.isNone(origins.domain))
			return Ref.update(events, Array.append(origins.app.href)).pipe(
				Effect.andThen(Effect.never),
				Effect.onInterrupt(() => Ref.update(events, Array.append('stopped')))
			)
		}).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner), Effect.forkChild)
		yield* TestClock.adjust('1 minute')
		assert.deepStrictEqual(yield* Ref.get(events), ['http://127.0.0.1:25102/'])
		yield* Ref.set(online, true)
		yield* TestClock.adjust('10 seconds')
		// The first server has let go of its port before the second takes it.
		assert.deepStrictEqual(yield* Ref.get(events), [
			'http://127.0.0.1:25102/',
			'stopped',
			'https://worker.example.ts.net:25102/'
		])
		yield* Fiber.interrupt(running)
	})
)

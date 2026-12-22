import {assert, it} from '@effect/vitest'

import {Array, Config, ConfigProvider, Data, Effect, Fiber, Function, Option, Ref, Sink, Stream} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {serveOnTailnet} from './cli.ts'

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

it.effect(
	'an app starts while Tailscale is offline, listens on this machine only, and starts over once it is named',
	Effect.fnUntraced(function* () {
		// What `tailscale status` prints; nothing while the daemon is down.
		const printed = yield* Ref.make(Option.none<string>())
		const spawner = ChildProcessSpawner.make(() =>
			Effect.map(Ref.get(printed), found => {
				const code = ChildProcessSpawner.ExitCode(Option.isSome(found) ? 0 : 1)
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
					stdout: found.pipe(Option.getOrElse(Function.constant('')), Stream.make, Stream.encodeText),
					unref: Effect.succeed(Effect.void)
				})
			})
		)
		const events = yield* Ref.make(Array.empty<string>())
		const running = yield* serveOnTailnet('25102', origins => {
			assert.isTrue(Option.isNone(origins.domain))
			return Effect.flatMap(Config.String('HOST'), host =>
				Ref.update(events, Array.append(`${origins.app.host} on ${host}`))
			).pipe(
				Effect.andThen(Effect.never),
				Effect.onInterrupt(() => Ref.update(events, Array.append('stopped')))
			)
		}).pipe(
			Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({HOST: '0.0.0.0'})),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
			Effect.forkChild
		)
		yield* TestClock.adjust('1 minute')
		assert.deepStrictEqual(yield* Ref.get(events), ['127.0.0.1:25102 on 127.0.0.1'])
		// Stopped, it still knows its last name; a name that is no host name is no address.
		yield* Ref.set(printed, Option.some('{"BackendState":"Stopped","Self":{"DNSName":"old.example.ts.net."}}'))
		yield* TestClock.adjust('10 seconds')
		yield* Ref.set(printed, Option.some('{"BackendState":"Running","Self":{"DNSName":"worker.123."}}'))
		yield* TestClock.adjust('10 seconds')
		yield* Ref.set(printed, Option.some('{"BackendState":"Running","Self":{"DNSName":"worker.example.ts.net/path"}}'))
		yield* TestClock.adjust('10 seconds')
		assert.strictEqual((yield* Ref.get(events)).length, 1)
		yield* Ref.set(printed, Option.some('{"BackendState":"Running","Self":{"DNSName":"worker.example.ts.net."}}'))
		yield* TestClock.adjust('10 seconds')
		// The first server has let go of its port before the second takes it.
		assert.deepStrictEqual(yield* Ref.get(events), [
			'127.0.0.1:25102 on 127.0.0.1',
			'stopped',
			'worker.example.ts.net:25102 on 0.0.0.0'
		])
		yield* Fiber.interrupt(running)
	})
)

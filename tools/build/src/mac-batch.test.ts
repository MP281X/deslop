import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, DateTime, Effect, Fiber, FileSystem, Ref} from 'effect'

import {TestClock} from 'effect/testing'

import {runBatch} from './mac-batch.ts'
import {ReleaseError} from './release-steps.ts'

// Archives take five minutes on the Mac and uploads eight. Each line carries its minute.
it.effect(
	'archives in turn, uploads beside the next archive, and leaves a skip or a failure to its own app',
	Effect.fnUntraced(function* () {
		const log = yield* Ref.make(Array.empty<string>())
		const note = Effect.fnUntraced(function* (text: string) {
			const now = yield* DateTime.now
			yield* Ref.update(log, Array.append(`${DateTime.toEpochMillis(now) / 60_000} ${text}`))
		})
		const batch = yield* runBatch(
			Array.map(['atlas', 'deploy', 'opm', 'scope', 'stash'], app => ({app})),
			{
				build: plan =>
					plan.app === 'deploy'
						? ReleaseError.make({message: 'archive_iphone exited with 65'})
						: Effect.andThen(Effect.sleep('5 minutes'), note(`archived ${plan.app}`)),
				done: 'in TestFlight',
				finish: plan =>
					Effect.andThen(
						Effect.sleep('8 minutes'),
						plan.app === 'opm' ? ReleaseError.make({message: 'export_iphone exited with 70'}) : Effect.void
					),
				held: plan => Effect.succeed(plan.app === 'atlas')
			}
		).pipe(
			Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({writeFileString: (_path, line) => note(line)})),
			Effect.provideService(
				ConfigProvider.ConfigProvider,
				ConfigProvider.fromUnknown({GITHUB_STEP_SUMMARY: '/summary'})
			),
			Effect.flip,
			Effect.forkChild
		)
		yield* TestClock.adjust('1 hour')
		assert.strictEqual((yield* Fiber.join(batch)).message, '2 of 5 apps failed: deploy, opm')
		assert.deepStrictEqual(yield* Ref.get(log), [
			'0 - atlas already in TestFlight\n',
			'0 - deploy failed: archive_iphone exited with 65\n',
			'5 archived opm',
			'10 archived scope',
			'13 - opm failed: export_iphone exited with 70\n',
			'15 archived stash',
			'18 - scope in TestFlight\n',
			'23 - stash in TestFlight\n'
		])
	})
)

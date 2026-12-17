import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	DateTime,
	Effect,
	Fiber,
	FileSystem,
	Number,
	Option,
	Record,
	Ref,
	Schema,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {Outcome, report, runBatch} from './mac-batch.ts'
import {ReleaseError} from './release-steps.ts'

const SCENARIOS: Record<string, Scenario> = {
	atlas: 'skipped',
	deploy: 'archive fails',
	gateway: 'upload stalls',
	opm: 'upload fails',
	portfolio: 'recheck fails',
	scope: 'ships',
	stash: 'ships'
}

// What happens to each app of the simulated batch.
export type Scenario = typeof Scenario.Type
export const Scenario = Schema.Literals([
	'archive fails',
	'recheck fails',
	'ships',
	'skipped',
	'upload fails',
	'upload stalls'
])

type Plan = {readonly app: string; readonly scenario: Scenario}

// Archives take five minutes on the Mac and uploads three; a stalled upload never ends. The log records each step with its minute.
const simulated = Effect.fnUntraced(function* () {
	const log = yield* Ref.make(Array.empty<string>())
	// Running uploads, and the most that ever ran at once.
	const running = yield* Ref.make(0)
	const most = yield* Ref.make(0)
	const note = Effect.fnUntraced(function* (event: string) {
		const now = yield* DateTime.now
		yield* Ref.update(log, Array.append(`${DateTime.toEpochMillis(now) / 60_000} ${event}`))
	})
	const upload = Effect.fnUntraced(function* (plan: Plan) {
		const count = yield* Ref.updateAndGet(running, Number.increment)
		yield* Ref.update(most, Number.max(count))
		yield* note(`uploading ${plan.app}`)
		if (plan.scenario === 'upload stalls') return yield* Effect.never
		yield* Effect.sleep('3 minutes')
		if (plan.scenario === 'upload fails') return yield* ReleaseError.make({message: 'export_iphone exited with 70'})
		yield* note(`uploaded ${plan.app}`)
	})
	const fiber = yield* pipe(
		runBatch(
			Array.map(Record.toEntries(SCENARIOS), entry => ({app: entry[0], scenario: entry[1]})),
			{
				build: {
					limit: '25 minutes',
					name: 'Archive',
					run: Effect.fnUntraced(function* (plan: Plan) {
						if (plan.scenario === 'archive fails') {
							return yield* ReleaseError.make({message: 'archive_iphone exited with 65'})
						}
						yield* Effect.sleep('5 minutes')
						yield* note(`archived ${plan.app}`)
					})
				},
				finish: Option.some({
					limit: '20 minutes',
					name: 'Sign and upload',
					run: (plan: Plan) => Effect.ensuring(upload(plan), Ref.update(running, Number.decrement))
				}),
				finishers: 2,
				recheck: (plan: Plan) =>
					plan.scenario === 'recheck fails'
						? Effect.fail(ReleaseError.make({message: 'gh api exited with 1'}))
						: Effect.succeed(Option.liftPredicate('built elsewhere', () => plan.scenario === 'skipped'))
			}
		),
		Effect.tap(() => note('batch done')),
		Effect.forkChild
	)
	yield* TestClock.adjust('2 hours')
	const outcomes = yield* Fiber.join(fiber)
	const events = yield* Ref.get(log)
	const highest = yield* Ref.get(most)
	return {events, highest, outcomes}
})

it.effect(
	'keeps every app independent: a skip, a failed archive, a stalled upload and a failed recheck leave the others to ship',
	Effect.fnUntraced(function* () {
		const batch = yield* simulated()
		assert.deepStrictEqual(batch.outcomes, [
			Outcome.cases.Skipped.make({app: 'atlas', reason: 'built elsewhere'}),
			Outcome.cases.Failed.make({app: 'deploy', message: 'archive_iphone exited with 65', stage: 'Archive'}),
			Outcome.cases.Failed.make({app: 'gateway', message: 'timed out after 20m', stage: 'Sign and upload'}),
			Outcome.cases.Failed.make({app: 'opm', message: 'export_iphone exited with 70', stage: 'Sign and upload'}),
			Outcome.cases.Failed.make({app: 'portfolio', message: 'gh api exited with 1', stage: 'Recheck'}),
			Outcome.cases.Done.make({app: 'scope'}),
			Outcome.cases.Done.make({app: 'stash'})
		])
	})
)

it.effect(
	'overlaps uploads with the next archive, two at most, and bounds a stalled upload',
	Effect.fnUntraced(function* () {
		const batch = yield* simulated()
		assert.deepStrictEqual(batch.events, [
			'5 archived gateway',
			'5 uploading gateway',
			'10 archived opm',
			'10 uploading opm',
			'15 archived scope',
			'15 uploading scope',
			'18 uploaded scope',
			'20 archived stash',
			'20 uploading stash',
			'23 uploaded stash',
			// The stalled upload's bound ends the batch. In turn, the same work would end at minute 49.
			'25 batch done'
		])
		assert.strictEqual(batch.highest, 2)
	})
)

it.effect(
	'lists every app in the summary and fails once after all of them',
	Effect.fnUntraced(function* () {
		const written = yield* Ref.make(Array.empty<string>())
		const fs = FileSystem.makeNoop({writeFileString: (_path, text) => Ref.update(written, Array.append(text))})
		const failure = yield* report(
			[
				Outcome.cases.Skipped.make({app: 'atlas', reason: 'already has this build in TestFlight'}),
				Outcome.cases.Failed.make({app: 'gateway', message: 'timed out after 20m', stage: 'Sign and upload'}),
				Outcome.cases.Done.make({app: 'stash'})
			],
			'uploaded to TestFlight'
		).pipe(
			Effect.provideService(FileSystem.FileSystem, fs),
			Effect.provideService(
				ConfigProvider.ConfigProvider,
				ConfigProvider.fromUnknown({GITHUB_STEP_SUMMARY: '/summary'})
			),
			Effect.flip
		)
		assert.instanceOf(failure, ReleaseError)
		assert.deepStrictEqual(yield* Ref.get(written), [
			'- atlas already has this build in TestFlight; skipped\n',
			'- gateway failed at Sign and upload: timed out after 20m\n',
			'- stash uploaded to TestFlight\n'
		])
	})
)

import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, String, Struct} from 'effect'

import {AppName, QuarterRuns, TraceId} from './contract.ts'
import {usesOf, usualBefore} from './quarters.ts'
import {foundOperations} from './range.ts'
import {countedRuns, talliesOf} from './runs.ts'
import type {RunColumns} from './runs.ts'

function passed(id: number, start: number, ms: number) {
	return {failed: 0, id, ms, start}
}

function broke(id: number, start: number, ms: number) {
	return {...passed(id, start, ms), failed: 1}
}

function columnsOf(app: string, name: string, runs: readonly ReturnType<typeof passed>[]) {
	return {
		app: AppName.make(app),
		duration: Array.map(runs, Struct.get('ms')),
		failed: Array.map(runs, Struct.get('failed')),
		id: Array.map(runs, Struct.get('id')),
		name,
		runtime: 'server',
		start: Array.map(runs, Struct.get('start'))
	} satisfies RunColumns
}

function countedOf(runs: readonly RunColumns[]) {
	return Array.map(talliesOf(runs), found => countedRuns(found.key, found.tally))
}

function detail(arrival: number, broken: Option.Option<string> = Option.none()) {
	return {
		arrival,
		broken,
		error: Option.as(broken, 'Timeout'),
		exception: Option.none(),
		id: TraceId.make(String.padStart(`${arrival}`, 32, '0'))
	}
}

it('adds an operation up across stretches as if it were read at once', () => {
	const early = [broke(1, 10, 40), passed(2, 20, 10)]
	const late = [passed(3, 1000, 30), broke(4, 1010, 20)]
	const [together] = countedOf([columnsOf('stash', 'read', [...early, ...late])])
	const [apart] = countedOf([columnsOf('stash', 'read', early), columnsOf('stash', 'read', late)])
	assert.deepStrictEqual(apart, together)
	assert.deepStrictEqual(
		Option.map(Option.fromUndefinedOr(apart), found => [found.operation.failures, found.slowest.id]),
		Option.some([2, 1])
	)
})

it('answers a tool with each operation’s slowest run and its newest failure in full', () => {
	const counted = countedOf([
		columnsOf('gateway', 'sync', [passed(3, 5, 1)]),
		columnsOf('stash', 'read', [passed(1, 10, 50), broke(2, 20, 1)])
	])
	const found = foundOperations(counted, {}, [detail(1), detail(2, Option.some('SELECT')), detail(3)])
	assert.deepStrictEqual(
		Array.map(found, row => [row.slowest, row.failure]),
		[
			[detail(3).id, Option.none()],
			[
				detail(1).id,
				Option.some({at: DateTime.makeUnsafe(20), error: Option.some('Timeout'), span: 'SELECT', trace: detail(2).id})
			]
		]
	)
})

// One quarter of an hour of `read` in Stash.
function quarter(at: number, fine: readonly number[], failed: readonly number[] = []) {
	return QuarterRuns.make({
		app: AppName.make('stash'),
		failed,
		name: 'read',
		passed: fine,
		passes: fine.length,
		quarter: at,
		runs: fine.length + failed.length,
		runtime: 'server'
	})
}

it('adds the quarters of an hour up, by the middle run of all, passed or failed', () => {
	assert.deepStrictEqual(
		Array.map(usesOf([quarter(10, [100, 9000]), quarter(13, [100], [100, 10_000])]), use => [
			use.runs,
			Duration.toMillis(use.typicalMs)
		]),
		[[5, 100]]
	)
})

it('takes what an operation usually takes from its newest hundred passing runs, and from no fewer than five', () => {
	assert.deepStrictEqual(usualBefore([Array.range(1, 100), [5000]]), Option.some(Duration.millis(75)))
	assert.deepStrictEqual(
		usualBefore([
			[1, 2],
			[3, 4]
		]),
		Option.none()
	)
})

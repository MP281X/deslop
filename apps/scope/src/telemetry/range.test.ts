import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, String, Struct} from 'effect'

import {AppName, TraceId} from './contract.ts'
import {foundOperations} from './range.ts'
import {countedRuns, hourlyUses, talliesOf, usesOf} from './runs.ts'
import type {RunColumns} from './runs.ts'

// The whole range has settled.
const SETTLED = {cutoff: 0, settledBefore: 1_000_000, until: Infinity}

function passed(id: number, start: number, ms: number) {
	return {failed: 0, id, ms, start}
}

function broke(id: number, start: number, ms: number) {
	return {...passed(id, start, ms), failed: 1}
}

function columnsOf(app: string, name: string, runs: readonly ReturnType<typeof passed>[]) {
	return {
		app: AppName.make(app),
		at: 0,
		duration: Array.map(runs, Struct.get('ms')),
		failed: Array.map(runs, Struct.get('failed')),
		id: Array.map(runs, Struct.get('id')),
		name,
		rooted: Array.map(runs, Function.constant(1)),
		runtime: 'server',
		start: Array.map(runs, Struct.get('start'))
	} satisfies RunColumns
}

function countedOf(runs: readonly RunColumns[]) {
	return Array.map(talliesOf(runs, SETTLED), found => countedRuns(found.key, found.tally))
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

it('adds an operation up across slots as if it were read at once', () => {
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

it('leaves out a run whose root may still arrive, until its minute is up', () => {
	const slots = [{...columnsOf('stash', 'read', [passed(1, 10, 5)]), rooted: [0]}]
	assert.deepStrictEqual(usesOf(slots, {...SETTLED, settledBefore: 10}), [])
	assert.lengthOf(usesOf(slots, {...SETTLED, settledBefore: 11}), 1)
})

it('counts what ran since the moment asked, wherever that falls in a slot, by the middle run of all', () => {
	const slots = [
		columnsOf('stash', 'read', [passed(1, 10, 9000), passed(2, 20, 100), passed(3, 30, 100), passed(4, 40, 10_000)]),
		columnsOf('stash', 'read', [passed(5, 50, 10_000), passed(6, 60, 10_000)])
	]
	assert.deepStrictEqual(
		Array.map(usesOf(slots, {...SETTLED, cutoff: 20}), use => [use.runs, Duration.toMillis(use.typicalMs)]),
		[[5, 10_000]]
	)
	assert.deepStrictEqual(Array.map(usesOf(slots, {...SETTLED, cutoff: 20, until: 50}), Struct.get('runs')), [3])
})

it('counts a run of the last day in one hour alone, wherever the day begins in a slot', () => {
	const minute = 60_000
	const slot = 20 * minute
	const day = {cutoff: 5 * minute, settledBefore: Infinity, until: Infinity}
	const runs = Array.map([10, 65, 1390, 1500], (start, id) => ({
		...columnsOf('stash', 'read', [passed(id, start * minute, 1)]),
		at: Math.floor((start * minute) / slot)
	}))
	assert.deepStrictEqual(
		Array.map(hourlyUses(runs, day, slot), use => [use.at, use.runs]),
		[
			[0, 1],
			[1, 1],
			[23, 2]
		]
	)
})

import {assert, it} from '@effect/vitest'

import {Array, Function, Option, String, Struct} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'

import {OperationKey, RetainedService, RunBehind, ServiceName, TraceId} from './contract.ts'
import {foundOperations, overviewOf, runBehind, trendsOf} from './range.ts'
import {countedRuns, runSlot, talliesOf} from './runs.ts'
import type {RunColumns} from './runs.ts'

// The whole range has settled.
const SETTLED = {cutoff: 0, settledBefore: 1_000_000}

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
		rooted: Array.map(runs, Function.constant(1)),
		runtime: 'server',
		start: Array.map(runs, Struct.get('start'))
	} satisfies RunColumns
}

function countedOf(slots: readonly (readonly RunColumns[])[]) {
	return Array.map(talliesOf(slots, SETTLED), found => countedRuns(found.key, found.tally, Option.none()))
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

const RETAINED = [
	RetainedService.make({count: 2, failures: 0, service: ServiceName.make('stash')}),
	RetainedService.make({count: 1, failures: 1, service: ServiceName.make('gateway')})
]

it('lists what needs a look before newer routes, and keeps an app that did nothing in the range', () => {
	const counted = countedOf([
		[
			columnsOf('stash', 'broken', [broke(1, 10, 5), broke(2, 20, 1)]),
			columnsOf('stash', 'recent', [passed(3, 30, 9), passed(4, 40, 2)])
		]
	])
	const overview = overviewOf(counted, [detail(2, Option.some('SELECT')), detail(3)], RETAINED)
	assert.deepStrictEqual(
		Array.map(overview.apps, app => [
			app.name,
			Array.map(app.operations, row => [row.name, row.count, row.telling.id])
		]),
		[
			['gateway', []],
			[
				'stash',
				[
					// A failing route opens its newest failure, a healthy one its slowest run.
					['broken', 2, detail(2).id],
					['recent', 2, detail(3).id]
				]
			]
		]
	)
})

it('adds an operation up across slots as if it were read at once', () => {
	const early = [broke(1, 10, 40), passed(2, 20, 10)]
	const late = [passed(3, 1000, 30), broke(4, 1010, 20)]
	const [together] = countedOf([[columnsOf('stash', 'read', [...early, ...late])]])
	const [apart] = countedOf([[columnsOf('stash', 'read', early)], [columnsOf('stash', 'read', late)]])
	assert.deepStrictEqual(apart, together)
	assert.deepStrictEqual(
		Option.map(Option.fromUndefinedOr(apart), found => [found.operation.state, found.slowest.id]),
		Option.some(['partial', 1])
	)
})

it('answers a tool with each operation’s slowest run and its newest failure in full', () => {
	const counted = countedOf([[columnsOf('stash', 'read', [passed(1, 10, 50), broke(2, 20, 1)])]])
	const apps = foundOperations(counted, [detail(1), detail(2, Option.some('SELECT'))], RETAINED)
	assert.deepStrictEqual(
		Array.flatMap(apps, app => Array.map(app.operations, row => [row.slowest, row.failure])),
		[[detail(1).id, Option.some({error: Option.some('Timeout'), span: 'SELECT', trace: detail(2).id})]]
	)
})

it('leaves out a run whose root may still arrive, until its minute is up', () => {
	const slot = runSlot(1, Option.none(), [{...columnsOf('stash', 'read', [passed(1, 10, 5)]), rooted: [0]}])
	assert.deepStrictEqual(slot.uses({cutoff: 0, settledBefore: 10}), [])
	assert.lengthOf(slot.uses({cutoff: 0, settledBefore: 11}), 1)
})

it('opens a bar on its newest failure, else its slowest run, within the app or route it is drawn for', () => {
	const slot = runSlot(7, Option.none(), [
		columnsOf('stash', 'read', [broke(1, 10, 5), broke(2, 20, 1), passed(3, 30, 90)]),
		columnsOf('stash', 'list', [passed(4, 40, 60), passed(5, 50, 20)]),
		columnsOf('trips', 'sync', [broke(6, 60, 2)])
	])
	const all = RunBehind.make({app: Option.none(), at: 7, operation: Option.none(), range: '1h'})
	const stash = RunBehind.make(Struct.assign(all, {app: Option.some(AppName.make('stash'))}))
	const list = OperationKey.make({app: AppName.make('stash'), name: 'list', runtime: 'server'})
	const bars = [
		all,
		stash,
		RunBehind.make(Struct.assign(stash, {operation: Option.some(list)})),
		RunBehind.make(Struct.assign(all, {at: 8}))
	]
	assert.deepStrictEqual(
		Array.map(bars, bar => runBehind({uses: slot.uses(SETTLED)}, bar)),
		[Option.some(6), Option.some(2), Option.some(4), Option.none()]
	)
})

it('draws each route of one app small, a quiet slot apart from a quick one and every failure marked', () => {
	const uses = [
		...runSlot(5, Option.none(), [
			columnsOf('stash', 'read', [passed(1, 10, 1000)]),
			columnsOf('trips', 'sync', [passed(2, 10, 5)])
		]).uses(SETTLED),
		...runSlot(7, Option.none(), [columnsOf('stash', 'read', [broke(3, 20, 1)])]).uses(SETTLED)
	]
	const trends = trendsOf({first: 4, uses}, AppName.make('stash'))
	assert.deepStrictEqual(Array.map(trends, Struct.pick(['failed', 'name'])), [{failed: [3], name: 'read'}])
	assert.deepStrictEqual(
		Array.flatMap(trends, trend => Array.take(trend.slots, 5)),
		[0, 100, 0, 1, 0]
	)
	assert.deepStrictEqual(
		Array.map(trends, trend => trend.slots.length),
		[60]
	)
})

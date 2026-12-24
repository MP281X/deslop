import {assert, it} from '@effect/vitest'

import {Array, Duration, Function, Option, String, Struct} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'

import {RetainedService, ServiceName, TraceId} from './contract.ts'
import {foundOperations} from './range.ts'
import {countedRuns, talliesOf, usesOf} from './runs.ts'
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

it('answers a tool with each operation’s slowest run and its newest failure in full, a quiet app with none', () => {
	const counted = countedOf([[columnsOf('stash', 'read', [passed(1, 10, 50), broke(2, 20, 1)])]])
	const apps = foundOperations(counted, [detail(1), detail(2, Option.some('SELECT'))], RETAINED)
	assert.deepStrictEqual(
		Array.flatMap(apps, app => Array.map(app.operations, row => [row.slowest, row.failure])),
		[[detail(1).id, Option.some({error: Option.some('Timeout'), span: 'SELECT', trace: detail(2).id})]]
	)
	assert.deepStrictEqual(Array.map(apps, Struct.get('name')), ['gateway', 'stash'])
})

it('leaves out a run whose root may still arrive, until its minute is up', () => {
	const slots = [[{...columnsOf('stash', 'read', [passed(1, 10, 5)]), rooted: [0]}]]
	assert.deepStrictEqual(usesOf(slots, {cutoff: 0, settledBefore: 10}), [])
	assert.lengthOf(usesOf(slots, {cutoff: 0, settledBefore: 11}), 1)
})

it('counts what ran since the moment asked, wherever that falls in a slot, by the middle run of all', () => {
	const slots = [
		[columnsOf('stash', 'read', [passed(1, 10, 9000), passed(2, 20, 100), passed(3, 30, 100), passed(4, 40, 10_000)])],
		[columnsOf('stash', 'read', [passed(5, 50, 10_000), passed(6, 60, 10_000)])]
	]
	assert.deepStrictEqual(
		Array.map(usesOf(slots, {...SETTLED, cutoff: 20}), use => [use.runs, Duration.toMillis(use.typicalMs)]),
		[[5, 10_000]]
	)
})

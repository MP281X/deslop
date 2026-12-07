import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Number, Option, pipe} from 'effect'

import {barsOf, boardOf, colorOrder, cpuLabel, indexOf, memoryLabel, servicesAt} from './screen.ts'

import {AppId} from '#inventory/contract.ts'
import {Sample} from '#metrics/contract.ts'
import type {AppSample, MachineHistory} from '#metrics/contract.ts'

const GIB = 1024 ** 3
const now = DateTime.makeUnsafe(86_400_000)
const second = Duration.seconds(1)
const build = AppId.make('service:user:build.service')
const quiet = AppId.make('service:user:quiet.service')
const web = AppId.make('service:user:web.service')

function app(id: AppId, cpu: number, memory: number) {
	return {cpu: Option.some(cpu), cpuCoverage: Option.some(second), id, memory: memory * GIB} satisfies AppSample
}

// The sample that closes the slot `ago` slots before the newest; a slot of a day lasts 24 minutes.
function sample(ago: number, cpu: number, apps: readonly AppSample[]) {
	const time = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - ago * 1_440_000)
	return Sample.make({
		apps: Option.some(apps),
		appsCoverage: second,
		cpu: Option.some(cpu),
		cpuCoverage: second,
		memoryCoverage: second,
		memoryTotal: 64 * GIB,
		memoryUsed: 16 * GIB,
		since: time,
		step: second,
		storageCoverage: second,
		storageUsed: Option.some(100 * GIB),
		time
	})
}

const history = {
	disks: [{mount: '/', total: 400 * GIB, used: 100 * GIB}],
	error: Option.none(),
	latestCpu: Option.none(),
	load: [],
	samples: [
		sample(30, 20, [app(build, 6, 0.2), app(quiet, 1, 0.1), app(web, 2, 2)]),
		sample(10, 80, [app(build, 70, 0.3), app(quiet, 2, 0.1), app(web, 3, 2.5)]),
		sample(0, 10, [app(build, 3, 0.2), app(quiet, 1, 0.1), app(web, 2, 2)])
	],
	stale: false,
	time: now
} satisfies MachineHistory
const board = boardOf(history, '24h')

function cpuAt(index: number) {
	return Option.flatMap(board.moments[index] ?? Option.none(), moment => moment.cpu)
}

it('puts each sample in the slot its time lies in, the newest last, and leaves unread slots empty', () => {
	assert.strictEqual(board.moments.length, 60)
	assert.deepStrictEqual(cpuAt(59), Option.some(10))
	assert.deepStrictEqual(cpuAt(49), Option.some(80))
	assert.deepStrictEqual(cpuAt(29), Option.some(20))
	assert.deepStrictEqual(board.moments[0], Option.none())
	assert.deepStrictEqual(board.moments[54], Option.none())
	assert.strictEqual(board.memoryPeak, 16)
})

it('starts at the busiest moment', () => {
	assert.strictEqual(board.peak, 49)
})

it('hides services that never used 4% of the CPU or 1 GB of memory in the range', () => {
	assert.deepStrictEqual(board.services, [build, web])
})

it('lists the busy services, the ones using most at the moment first', () => {
	assert.deepStrictEqual(
		Array.map(servicesAt(board, board.peak), use => use.id),
		[build, web]
	)
	assert.deepStrictEqual(
		Array.map(servicesAt(board, 59), use => use.id),
		[web, build]
	)
})

it('keeps a chosen moment by its calendar slot, which leaves the window when it ages out', () => {
	assert.deepStrictEqual(indexOf(board, board.first + 12), Option.some(12))
	assert.deepStrictEqual(indexOf(board, board.first - 1), Option.none())
	assert.deepStrictEqual(indexOf(board, board.first + 59 + 1), Option.none())
})

it('draws the busiest moment at full strength and every row on one scale', () => {
	const bars = barsOf(
		board,
		id =>
			pipe(
				'blue',
				Option.liftPredicate(() => id === build),
				Option.getOrElse(Function.constant('green'))
			),
		'grey'
	)
	const busiest = Array.filter(bars.machine.up, bar => bar.x === 49)
	assert.strictEqual(busiest[0]?.opacity, 1)
	assert.strictEqual(Number.sumAll(Array.map(busiest, bar => bar.y)), 0.8)
	assert.strictEqual(bars.machine.memoryScale, 16 * 1.06)
	assert.deepStrictEqual(
		pipe(
			bars.rows[build]?.up ?? [],
			Array.findFirst(bar => bar.x === 49),
			Option.map(bar => bar.y)
		),
		Option.some(1)
	)
	assert.deepStrictEqual(
		pipe(
			bars.rows[web]?.up ?? [],
			Array.findFirst(bar => bar.x === 49),
			Option.map(bar => bar.y)
		),
		Option.some(3 / 70)
	)
})

it('words CPU and memory as the board shows them', () => {
	assert.strictEqual(cpuLabel(26.4), '26%')
	assert.strictEqual(cpuLabel(0.14), '0.1%')
	assert.strictEqual(cpuLabel(0.01), '0%')
	assert.strictEqual(memoryLabel(32), '32 GB')
	assert.strictEqual(memoryLabel(7.43), '7.4 GB')
	assert.strictEqual(memoryLabel(0.15), '154 MB')
})

it('orders colours by the inventory alone, so a range never recolours a service', () => {
	const old = AppId.make('service:user:old.service')
	const named = {[build]: 'build', [web]: 'web'}
	assert.deepStrictEqual(colorOrder(named, {...board, services: [web, build]}), [build, web])
	assert.deepStrictEqual(colorOrder(named, {...board, services: [old, quiet, web]}), [build, web, old, quiet])
})

import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, Predicate, Struct, pipe} from 'effect'

import {appLine, chipOf, figuresOf, lookRank, sortBy, sortChoices} from './screen.ts'

import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import {listItem} from '#inventory/screen.ts'
import {matchesQuery} from '#workspace/screen.ts'

const NOW = DateTime.makeUnsafe('2026-12-17T12:00:00Z')

function app(
	name: string,
	options: {readonly failed?: boolean; readonly restarts?: number; readonly started?: DateTime.Utc}
) {
	const failed = options.failed === true
	return listItem(
		{
			exposures: [],
			item: InventoryItem.make({
				active: !failed,
				detail: '',
				failure: failed ? Option.some({at: Option.none(), reason: 'Killed by SIGKILL'}) : Option.none(),
				health: failed ? 'error' : 'quiet',
				id: ItemId.make(`user:${name}.service`),
				kind: 'service',
				name: UnitId.make(`${name}.service`),
				running: !failed,
				started: Option.fromUndefinedOr(options.started),
				state: failed ? 'failed' : 'running',
				url: Option.none()
			})
		},
		NOW,
		// Effect's makeBy always makes one, so no restarts is its own case.
		Predicate.isUndefined(options.restarts)
			? []
			: Array.makeBy(options.restarts, index => DateTime.subtract(NOW, {minutes: 10 * Number.increment(index)}))
	)
}

const FIGURES = Option.some(figuresOf(Option.some(3), Option.some(96e6)))

it('describes a running app by its uptime and figures, without a chip', () => {
	const running = app('scope', {started: DateTime.subtract(NOW, {days: 3, hours: 2})})
	assert.deepStrictEqual(appLine(running, FIGURES), Option.some('up 3 d · CPU 3 % · RAM 96 MB'))
	assert.deepStrictEqual(chipOf(running), Option.none())
})

it('says a failing app’s restarts before its figures and marks it failed', () => {
	const failing = app('stash', {failed: true, restarts: 1})
	assert.deepStrictEqual(appLine(failing, FIGURES), Option.some('1 restart in 1 h · CPU 3 % · RAM 96 MB'))
	assert.deepStrictEqual(chipOf(failing), Option.some({label: 'Failed', state: 'error' as const}))
	assert.deepStrictEqual(appLine(app('trips', {failed: true}), Option.none()), Option.some('Killed by SIGKILL'))
})

it('marks repeated restarts of a running app while its line keeps its uptime', () => {
	const restarting = app('gateway', {restarts: 2, started: DateTime.subtract(NOW, {minutes: 40})})
	assert.deepStrictEqual(appLine(restarting, Option.none()), Option.some('up 40 min'))
	assert.deepStrictEqual(chipOf(restarting), Option.some({label: '2 restarts', state: 'warning' as const}))
})

it('leads with failures, then repeated restarts, keeping the order within each', () => {
	const rows = [
		app('caddy', {}),
		app('gateway', {restarts: 2}),
		app('scope', {}),
		app('stash', {failed: true}),
		app('trips', {restarts: 1})
	]
	assert.deepStrictEqual(pipe(rows, Array.sortWith(lookRank, Number.Order), Array.map(Struct.get('id'))), [
		'user:stash.service',
		'user:gateway.service',
		'user:caddy.service',
		'user:scope.service',
		'user:trips.service'
	])
})

it('turns a metric sort from highest first to lowest first, then back to problems first', () => {
	const cpu = sortBy(Option.none(), 'cpu')
	const lowest = sortBy(cpu, 'cpu')
	assert.deepStrictEqual(
		Array.map(sortChoices(cpu), choice => [choice.id, choice.checked]),
		[
			['problems', false],
			['cpu', true],
			['memory', false]
		]
	)
	assert.isTrue(Option.exists(lowest, Struct.get('ascending')))
	assert.deepStrictEqual(sortBy(lowest, 'cpu'), Option.none())
	assert.deepStrictEqual(sortBy(lowest, 'problems'), Option.none())
})

it('searches any of a row’s words, ignoring case and surrounding space', () => {
	assert.isTrue(matchesQuery('  ', ['scope']))
	assert.isTrue(matchesQuery(' GATE', ['Gateway', 'deslop-gateway.service']))
	assert.isFalse(matchesQuery('trips', ['Gateway']))
})

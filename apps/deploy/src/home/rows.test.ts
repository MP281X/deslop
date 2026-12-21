import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {lookRank, rowLine} from './screen.ts'

import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import {listItem} from '#inventory/screen.ts'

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

it('says a failed job failed, why, and when it runs next, and only its next run once it is well', () => {
	const next = Option.some(DateTime.add(NOW, {hours: 1}))
	function job(options: {readonly failed: boolean}) {
		const row = app('backup', {failed: options.failed})
		return Option.getOrThrow(
			rowLine(
				listItem(
					{exposures: [], item: InventoryItem.make({...row.item, next, running: false, scheduled: Option.some(true)})},
					NOW,
					[]
				)
			)
		)
	}
	assert.isTrue(String.startsWith(job({failed: true}), 'Failed · Killed by SIGKILL · Next '))
	assert.isTrue(String.startsWith(job({failed: false}), 'Next '))
})

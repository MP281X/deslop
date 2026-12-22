import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ActivityOverview} from '@deslop/runtime/shared/activity'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {inventoryAge, inventoryStatus} from './workspace/screen.ts'

import {
	FailureCount,
	InventoryItem,
	InventoryRow,
	InventoryWatch,
	ItemId,
	SourceRead,
	UnitId
} from '#inventory/contract.ts'
import {totals} from '#inventory/scope.ts'
import {rowsOf} from '#inventory/screen.ts'
import {deslopApp} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

const now = DateTime.makeUnsafe(0)
const first = ItemId.make('user:deslop-first.service')
const second = ItemId.make('user:deslop-second.service')

function unitItem(id: ItemId) {
	return InventoryItem.make({
		detail: '',
		id,
		kind: 'service',
		name: UnitId.make(String.slice(id, 5)),
		owned: Option.some(true),
		scope: Option.some('user'),
		state: 'running',
		url: Option.none()
	})
}

function inventory(ids: readonly ItemId[], options: {readonly failed: boolean}) {
	return AsyncResult.success(
		InventoryWatch.make({
			host: 'orion',
			rows: Array.map(ids, id => InventoryRow.make({exposures: [], item: unitItem(id), listeners: [], programs: []})),
			scopeOrigin: Option.none(),
			sources: [
				SourceRead.make({error: Option.liftPredicate('unavailable', () => options.failed), name: 'User services'})
			],
			time: now
		})
	)
}

it('maps only owned app units to their exact Scope source over the hour on screen', () => {
	const service = unitItem(ItemId.make('user:deslop-stash.service'))
	const similar = unitItem(ItemId.make('user:deslop-stash-mirror.service'))
	assert.deepStrictEqual(deslopApp(service), Option.some('stash'))
	assert.deepStrictEqual(deslopApp(similar), Option.some('stash-mirror'))
	assert.deepStrictEqual(deslopApp({...service, owned: Option.none()}), Option.none())
	assert.deepStrictEqual(deslopApp({...service, scope: Option.some('system')}), Option.none())
	assert.deepStrictEqual(deslopApp(unitItem(ItemId.make('user:preview-stash.service'))), Option.none())
})

it('says a kept inventory failed to refresh and how old it is, and nothing of a live one', () => {
	const result = inventory([first], {failed: false})
	const outage = AsyncResult.failure(Cause.fail(DeployError.make({message: 'Unavailable'})), {
		previousSuccess: Option.some(result)
	})
	assert.deepStrictEqual(inventoryStatus(AsyncResult.waiting(result)), Option.none())
	assert.deepStrictEqual(inventoryAge(AsyncResult.waiting(result), now), Option.none())
	assert.deepStrictEqual(inventoryStatus(outage), Option.some('Couldn’t refresh apps. Check the Deploy service.'))
	assert.deepStrictEqual(inventoryAge(outage, DateTime.add(now, {minutes: 8})), Option.some('8m ago'))
	assert.strictEqual(rowsOf(outage).length, 1)
})

it('names failed sources and dates a stalled inventory even while the transport stays connected', () => {
	assert.deepStrictEqual(
		inventoryStatus(inventory([first], {failed: true})),
		Option.some('Unavailable · User services')
	)
	assert.deepStrictEqual(
		inventoryAge(inventory([first], {failed: false}), DateTime.add(now, {seconds: 31})),
		Option.some('Just now')
	)
	assert.deepStrictEqual(
		inventoryAge(inventory([first], {failed: false}), DateTime.add(now, {seconds: 30})),
		Option.none()
	)
})

it('keeps the rows through a lost connection and says it is reconnecting', () => {
	const lost = AsyncResult.failureWithPrevious(
		Cause.fail(AuthError.make({message: 'Disconnected', reason: AuthReason.cases.Unavailable.make({})})),
		{previous: Option.some(inventory([second], {failed: false}))}
	)
	assert.deepStrictEqual(inventoryStatus(lost), Option.some('Reconnecting…'))
	assert.lengthOf(rowsOf(lost), 1)
})

it('sums failures across activity slots, omitting apps with no failures', () => {
	const reading = Schema.decodeSync(ActivityOverview)({
		apps: [
			{
				name: 'stash',
				slots: [
					{at: 0, failures: 2, runs: 10},
					{at: 1, failures: 3, runs: 6}
				]
			},
			{name: 'trips', slots: [{at: 0, failures: 0, runs: 5}]}
		],
		first: 0,
		operations: [],
		slot: 60_000
	})
	assert.deepStrictEqual(totals(reading), [FailureCount.make({app: 'stash', count: 5})])
})

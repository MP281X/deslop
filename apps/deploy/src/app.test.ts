import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ActivityOverview} from '@deslop/runtime/shared/activity'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {DeployRoute, scopeApp} from './reads.ts'
import {inventoryAge, inventoryStatus, selectHistory} from './workspace/screen.ts'

import {
	FailureCount,
	AppId,
	InventoryItem,
	InventoryRow,
	InventoryWatch,
	ItemId,
	SourceRead,
	UnitId
} from '#inventory/contract.ts'
import {totals} from '#inventory/scope.ts'
import {rowsOf} from '#inventory/screen.ts'
import {DeployError} from '#machine/contract.ts'
import {AppHour} from '#metrics/contract.ts'

const now = DateTime.makeUnsafe(0)
const first = ItemId.make('user:deslop-first.service')
const second = ItemId.make('user:deslop-second.service')
const secondKey = AppId.make('service:user:deslop-second.service')
const home = DeployRoute.Home({search: {}})
const empty = {
	appHistory: AsyncResult.initial(),
	defaultApp: Option.none(),
	effectiveApp: Option.none(),
	starts: AsyncResult.initial()
}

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
			host: Option.none(),
			rows: Array.map(ids, id => InventoryRow.make({exposures: [], item: unitItem(id), listeners: []})),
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
	assert.deepStrictEqual(scopeApp(service), Option.some('stash'))
	assert.deepStrictEqual(scopeApp(similar), Option.some('stash-mirror'))
	assert.deepStrictEqual(scopeApp({...service, owned: Option.none()}), Option.none())
	assert.deepStrictEqual(scopeApp({...service, scope: Option.some('system')}), Option.none())
	assert.deepStrictEqual(scopeApp(unitItem(ItemId.make('user:preview-stash.service'))), Option.none())
})

it('only reads history for an expanded row', () => {
	const result = inventory([first, second], {failed: false})
	assert.deepStrictEqual(selectHistory(empty, home, result).effectiveApp, Option.none())
})

it('opens only the linked unit, keeps its history through a temporary failure, and never opens a replacement', () => {
	const result = inventory([first, second], {failed: false})
	const route = DeployRoute.Home({search: {app: Option.some(second)}})
	const linked = selectHistory(empty, route, result)
	assert.deepStrictEqual(linked.effectiveApp, Option.some(secondKey))
	const appHistory = AsyncResult.success(
		AppHour.make({
			processError: Option.none(),
			processes: [],
			restartError: Option.none(),
			restartPending: false,
			restarts: [now],
			time: now
		})
	)
	const outage = selectHistory(
		{...linked, appHistory},
		route,
		AsyncResult.failure(Cause.fail(DeployError.make({message: 'Unavailable'})), {previousSuccess: Option.some(result)})
	)
	assert.deepStrictEqual(outage.effectiveApp, linked.effectiveApp)
	assert.strictEqual(outage.appHistory, appHistory)
	assert.isTrue(Option.isNone(selectHistory(outage, route, inventory([first], {failed: false})).effectiveApp))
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

it('retains the selected workload through a transport outage and clears the notice after a fresh scan', () => {
	const current = inventory([second], {failed: false})
	const outage = AsyncResult.failureWithPrevious(
		Cause.fail(AuthError.make({message: 'Disconnected', reason: AuthReason.cases.Unavailable.make({})})),
		{previous: Option.some(current)}
	)
	const route = DeployRoute.Home({search: {app: Option.some(second)}})
	const active = selectHistory(empty, route, current)
	const lost = selectHistory(active, route, outage)
	assert.deepStrictEqual(inventoryStatus(lost.inventory), Option.some('Reconnecting…'))
	assert.deepStrictEqual(lost.effectiveApp, Option.some(secondKey))
	assert.lengthOf(rowsOf(lost.inventory), 1)
	const resumed = selectHistory(lost, route, inventory([first, second], {failed: false}))
	assert.deepStrictEqual(resumed.effectiveApp, lost.effectiveApp)
	assert.deepStrictEqual(inventoryStatus(resumed.inventory), Option.none())
	assert.lengthOf(rowsOf(resumed.inventory), 2)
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

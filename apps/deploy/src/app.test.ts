import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {listRoute, routeDepth, selectRoute} from './app-detail/screen.ts'
import {DeployRoute, scopePath} from './reads.ts'
import {Requested, acknowledge, inventoryStatus, selectHistory} from './workspace/screen.ts'

import {AppId, InventoryItem, InventoryWatch, ItemId, SourceRead, UnitId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {DeployError} from '#machine/contract.ts'
import {MACHINE} from '#machine/screen.ts'
import {AppHour} from '#metrics/contract.ts'

const now = DateTime.makeUnsafe(0)
const first = ItemId.make('user:deslop-first.service')
const second = ItemId.make('user:deslop-second.service')
const firstKey = AppId.make('service:user:deslop-first.service')
const secondKey = AppId.make('service:user:deslop-second.service')
const home = DeployRoute.Home({search: {}})
const empty = {appHistory: AsyncResult.initial(), defaultApp: Option.none(), effectiveApp: Option.none()}

function unitItem(id: ItemId) {
	return InventoryItem.make({
		detail: '',
		id,
		kind: 'service',
		name: UnitId.make(String.slice(id, 5)),
		owned: Option.some(true),
		running: true,
		scope: Option.some('user'),
		state: 'running',
		url: Option.none()
	})
}

function inventory(ids: readonly ItemId[], options: {readonly failed: boolean}) {
	return AsyncResult.success(
		InventoryWatch.make({
			items: Array.map(ids, unitItem),
			scopeOrigin: Option.none(),
			sources: [
				SourceRead.make({error: Option.liftPredicate('unavailable', () => options.failed), name: 'User services'})
			],
			time: now
		})
	)
}

it('maps only owned app units to their exact Scope source at the selected range', () => {
	const service = unitItem(ItemId.make('user:deslop-stash.service'))
	const similar = unitItem(ItemId.make('user:deslop-stash-mirror.service'))
	assert.deepStrictEqual(scopePath(service, '10m'), Option.some('/?source=stash&range=10m'))
	assert.deepStrictEqual(scopePath(similar, '7d'), Option.some('/?source=stash-mirror&range=7d'))
	assert.deepStrictEqual(scopePath({...service, owned: Option.none()}, '10m'), Option.none())
	assert.deepStrictEqual(scopePath({...service, scope: Option.some('system')}, '10m'), Option.none())
	assert.deepStrictEqual(scopePath(unitItem(ItemId.make('user:preview-stash.service')), '10m'), Option.none())
})

it('folded list keeps the default target without asking for its process history', () => {
	const result = inventory([first, second], {failed: false})
	const folded = selectHistory(empty, home, result, {implicitDetailVisible: false})
	assert.deepStrictEqual(folded.defaultApp, Option.some(first))
	assert.isTrue(Option.isNone(folded.effectiveApp))
	const wide = selectHistory(folded, home, result, {implicitDetailVisible: true})
	assert.deepStrictEqual(wide.effectiveApp, Option.some(firstKey))
	const foldedAgain = selectHistory(wide, home, result, {implicitDetailVisible: false})
	assert.deepStrictEqual(foldedAgain.defaultApp, folded.defaultApp)
	assert.isTrue(Option.isNone(foldedAgain.effectiveApp))
	assert.deepStrictEqual(
		selectHistory(foldedAgain, home, result, {implicitDetailVisible: true}).effectiveApp,
		wide.effectiveApp
	)
})

it('returning from a folded detail never selects the implicit history', () => {
	const result = inventory([first, second], {failed: false})
	// A folded detail is explicit, so it reports no implicit detail.
	const detail = selectHistory(empty, DeployRoute.Home({search: {app: Option.some(second)}}), result, {
		implicitDetailVisible: false
	})
	assert.deepStrictEqual(detail.effectiveApp, Option.some(secondKey))
	// The route reaches Deploy before the layout receives its new props.
	const back = selectHistory(detail, home, result, {implicitDetailVisible: detail.implicitDetailVisible})
	assert.deepStrictEqual(back.defaultApp, Option.some(first))
	assert.isTrue(Option.isNone(back.effectiveApp))
})

it('holds the linked target without reading it while its list is folded', () => {
	const result = inventory([first, second], {failed: false})
	const detail = selectHistory(empty, DeployRoute.Home({search: {app: Option.some(second)}}), result, {
		implicitDetailVisible: false
	})
	assert.deepStrictEqual(detail.effectiveApp, Option.some(secondKey))
	const list = DeployRoute.Home({search: {app: Option.some(second), pane: Option.some('apps')}})
	const back = selectHistory(detail, list, result, {implicitDetailVisible: detail.implicitDetailVisible})
	assert.isTrue(Option.isNone(back.effectiveApp))
	assert.isTrue(Option.isNone(selectHistory(empty, list, result, {implicitDetailVisible: false}).effectiveApp))
	assert.deepStrictEqual(
		selectHistory(back, list, result, {implicitDetailVisible: true}).effectiveApp,
		Option.some(secondKey)
	)
})

it('opens only the linked unit, keeps its history through a temporary failure, and never opens a replacement', () => {
	const result = inventory([first, second], {failed: false})
	const route = DeployRoute.Home({search: {app: Option.some(second)}})
	const linked = selectHistory(empty, route, result, {implicitDetailVisible: false})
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
		AsyncResult.failure(Cause.fail(DeployError.make({message: 'Unavailable'})), {previousSuccess: Option.some(result)}),
		{implicitDetailVisible: true}
	)
	assert.deepStrictEqual(outage.effectiveApp, linked.effectiveApp)
	assert.strictEqual(outage.appHistory, appHistory)
	assert.isTrue(
		Option.isNone(
			selectHistory(outage, route, inventory([first], {failed: false}), {implicitDetailVisible: true}).effectiveApp
		)
	)
})

it('replaces an implicit target only after its source confirms absence', () => {
	const degraded = selectHistory(
		selectHistory(empty, home, inventory([first, second], {failed: false}), {implicitDetailVisible: true}),
		home,
		inventory([second], {failed: true}),
		{implicitDetailVisible: true}
	)
	assert.deepStrictEqual(degraded.defaultApp, Option.some(first))
	const confirmed = selectHistory(degraded, home, inventory([second], {failed: false}), {implicitDetailVisible: true})
	assert.deepStrictEqual(confirmed.defaultApp, Option.some(second))
	assert.deepStrictEqual(confirmed.effectiveApp, Option.some(secondKey))
})

it('acknowledges each exact target without replacing another request, and a repeat replaces its own', () => {
	const restart = Requested.make({id: first, text: 'Restart requested'})
	const run = Requested.make({id: second, text: 'Restart requested'})
	const next = acknowledge(acknowledge([], restart, 1), run, 2)
	assert.deepStrictEqual(Array.map(next, Struct.get('id')), [first, second])
	assert.deepStrictEqual(
		Array.map(acknowledge(next, run, 3), ack => [ack.id, ack.write]),
		[
			[first, 1],
			[second, 3]
		]
	)
})

it('a job opened from its service goes back to that service, a service back to the list, and the worker opens its own detail', () => {
	const job = ItemId.make('user:deslop-first-update.service')
	const rows = rowsOf(
		AsyncResult.success(
			InventoryWatch.make({
				items: [unitItem(first), {...unitItem(job), scheduled: Option.some(true)}],
				scopeOrigin: Option.none(),
				sources: [],
				time: now
			})
		)
	)
	const service = DeployRoute.Home({
		search: {app: Option.some(first), pane: Option.some('process'), range: Option.some('1h')}
	})
	const opened = selectRoute(service, job, rows)
	assert.deepStrictEqual(opened.search.from, Option.some(first))
	assert.deepStrictEqual(routeDepth(opened), Option.some(2))
	assert.deepStrictEqual(listRoute(opened, {missing: false}).search.app, Option.some(first))
	assert.deepStrictEqual(listRoute(opened, {missing: false}).search.pane, Option.some('process'))
	assert.deepStrictEqual(listRoute(opened, {missing: false}).search.range, Option.some('1h'))
	assert.isTrue(Option.isNone(selectRoute(home, job, rows).search.from))
	assert.deepStrictEqual(routeDepth(selectRoute(service, MACHINE, rows)), Option.some(1))
	assert.deepStrictEqual(listRoute(service, {missing: false}).search.pane, Option.some('apps'))
})

it('says a kept or saved inventory is not current, and nothing of a live one', () => {
	const result = inventory([first], {failed: false})
	const outage = AsyncResult.failure(Cause.fail(DeployError.make({message: 'Unavailable'})), {
		previousSuccess: Option.some(result)
	})
	assert.deepStrictEqual(inventoryStatus(AsyncResult.waiting(result), now), Option.none())
	assert.deepStrictEqual(inventoryStatus(outage, now), Option.some('Couldn’t refresh apps'))
	assert.strictEqual(rowsOf(outage).length, 1)
})

it('names failed sources and calls out a stalled inventory even while the transport stays connected', () => {
	assert.deepStrictEqual(
		inventoryStatus(inventory([first], {failed: true}), now),
		Option.some('Unavailable · User services')
	)
	assert.deepStrictEqual(
		inventoryStatus(inventory([first], {failed: false}), DateTime.add(now, {seconds: 31})),
		Option.some('Inventory may be out of date')
	)
})

import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {listRoute, routeDepth, selectRoute} from './app-detail/screen.ts'
import {DeployRoute, scopePath} from './reads.ts'
import {inventoryAge, inventoryStatus, selectHistory} from './workspace/screen.ts'

import {AppId, InventoryItem, InventoryWatch, ItemId, SourceRead, UnitId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {DeployError} from '#machine/contract.ts'
import {MACHINE} from '#machine/screen.ts'
import {AppHour, AppStarts} from '#metrics/contract.ts'

const now = DateTime.makeUnsafe(0)
const first = ItemId.make('user:deslop-first.service')
const second = ItemId.make('user:deslop-second.service')
const secondKey = AppId.make('service:user:deslop-second.service')
const home = DeployRoute.Home({search: {}})
const empty = {
	appHistory: AsyncResult.initial(),
	defaultApp: Option.none(),
	effectiveApp: Option.none(),
	processDays: AsyncResult.initial(),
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
			items: Array.map(ids, unitItem),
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
	assert.deepStrictEqual(scopePath(service), Option.some('/?source=stash'))
	assert.deepStrictEqual(scopePath(similar), Option.some('/?source=stash-mirror'))
	assert.deepStrictEqual(scopePath({...service, owned: Option.none()}), Option.none())
	assert.deepStrictEqual(scopePath({...service, scope: Option.some('system')}), Option.none())
	assert.deepStrictEqual(scopePath(unitItem(ItemId.make('user:preview-stash.service'))), Option.none())
})

it('opens the failed row the home ranks first: the most restarts, else the inventory order', () => {
	const failing = AsyncResult.success(
		InventoryWatch.make({
			items: [
				{...unitItem(first), health: 'error' as const},
				{...unitItem(second), health: 'error' as const}
			],
			scopeOrigin: Option.none(),
			sources: [],
			time: now
		})
	)
	assert.deepStrictEqual(
		selectHistory(empty, home, failing, {implicitDetailVisible: true}).defaultApp,
		Option.some(first)
	)
	const starts = AsyncResult.success(
		AppStarts.make({
			apps: [{at: Array.makeBy(5, minute => DateTime.makeUnsafe(-minute * 60_000)), id: secondKey}],
			error: Option.none(),
			time: now
		})
	)
	assert.deepStrictEqual(
		selectHistory({...empty, starts}, home, failing, {implicitDetailVisible: true}).defaultApp,
		Option.some(second)
	)
})

it('opens a service by default and reads its history only when visible', () => {
	const result = inventory([first, second], {failed: false})
	const folded = selectHistory(empty, home, result, {implicitDetailVisible: false})
	assert.deepStrictEqual(folded.defaultApp, Option.some(first))
	assert.isTrue(Option.isNone(folded.effectiveApp))
	const wide = selectHistory(folded, home, result, {implicitDetailVisible: true})
	assert.deepStrictEqual(wide.defaultApp, Option.some(first))
	assert.deepStrictEqual(wide.effectiveApp, Option.some(AppId.make('service:user:deslop-first.service')))
	assert.isTrue(
		Option.isNone(selectHistory(empty, home, AsyncResult.initial(), {implicitDetailVisible: true}).defaultApp)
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

it('uses an available service through a degraded inventory', () => {
	const degraded = selectHistory(
		selectHistory(empty, home, inventory([first, second], {failed: false}), {implicitDetailVisible: true}),
		home,
		inventory([second], {failed: true}),
		{implicitDetailVisible: true}
	)
	assert.deepStrictEqual(degraded.defaultApp, Option.some(second))
	assert.deepStrictEqual(degraded.effectiveApp, Option.some(secondKey))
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
	const service = DeployRoute.Home({search: {app: Option.some(first), pane: Option.some('process')}})
	const opened = selectRoute(service, job, rows)
	assert.deepStrictEqual(opened.search.from, Option.some(first))
	assert.deepStrictEqual(routeDepth(opened), Option.some(2))
	assert.deepStrictEqual(listRoute(opened, {missing: false}).search.app, Option.some(first))
	assert.deepStrictEqual(listRoute(opened, {missing: false}).search.pane, Option.some('process'))
	assert.isTrue(Option.isNone(selectRoute(home, job, rows).search.from))
	assert.deepStrictEqual(routeDepth(selectRoute(service, MACHINE, rows)), Option.some(1))
	assert.deepStrictEqual(listRoute(service, {missing: false}).search.pane, Option.some('apps'))
})

it('says a kept inventory failed to refresh and how old it is, and nothing of a live one', () => {
	const result = inventory([first], {failed: false})
	const outage = AsyncResult.failure(Cause.fail(DeployError.make({message: 'Unavailable'})), {
		previousSuccess: Option.some(result)
	})
	assert.deepStrictEqual(inventoryStatus(AsyncResult.waiting(result)), Option.none())
	assert.deepStrictEqual(inventoryAge(AsyncResult.waiting(result), now), Option.none())
	assert.deepStrictEqual(inventoryStatus(outage), Option.some('Couldn’t refresh apps. Check the Deploy service.'))
	assert.deepStrictEqual(inventoryAge(outage, DateTime.add(now, {minutes: 8})), Option.some('8\u00a0min ago'))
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

it('leaves the detail empty when there are no exposures to select', () => {
	const route = DeployRoute.Home({search: {page: Option.some('exposures' as const)}})
	const selected = selectHistory(empty, route, inventory([first], {failed: false}), {implicitDetailVisible: true})
	assert.isTrue(Option.isNone(selected.defaultApp))
	assert.isTrue(Option.isNone(selected.effectiveApp))
})

it('retains the selected workload through a transport outage and clears the notice after a fresh scan', () => {
	const current = inventory([second], {failed: false})
	const outage = AsyncResult.failureWithPrevious(
		Cause.fail(AuthError.make({message: 'Disconnected', reason: AuthReason.cases.Unavailable.make({})})),
		{previous: Option.some(current)}
	)
	const route = DeployRoute.Home({search: {app: Option.some(second)}})
	const active = selectHistory(empty, route, current, {implicitDetailVisible: false})
	const lost = selectHistory(active, route, outage, {implicitDetailVisible: false})
	assert.deepStrictEqual(inventoryStatus(lost.inventory), Option.some('Reconnecting…'))
	assert.deepStrictEqual(lost.effectiveApp, Option.some(secondKey))
	assert.lengthOf(rowsOf(lost.inventory), 1)
	const resumed = selectHistory(lost, route, inventory([first, second], {failed: false}), {implicitDetailVisible: true})
	assert.deepStrictEqual(resumed.effectiveApp, lost.effectiveApp)
	assert.deepStrictEqual(inventoryStatus(resumed.inventory), Option.none())
	assert.lengthOf(rowsOf(resumed.inventory), 2)
})

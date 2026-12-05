import {Array, Boolean, DateTime, Equal, Function, HashMap, Option, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {clockOf, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, appOf, isDetail, scopePath, selectedRange} from '#reads'

import {ExposeInput} from '#exposures/contract.ts'
import {ItemId} from '#inventory/contract.ts'
import type {AppId, InventoryItem} from '#inventory/contract.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {
	host,
	shown,
	reasonOf,
	statusLine,
	addressOf,
	listItem,
	ownerOf,
	rowsOf,
	absenceConfirmed
} from '#inventory/screen.ts'
import {availablePorts, stoppableUnit, workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import {MACHINE} from '#machine/screen.ts'
import type {AppHour, MachineHistory} from '#metrics/contract.ts'
import {appFigures, appReadings, cpuPercentOf, memoryOf, restartReason} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'
import {processRows, trendOf} from '#processes/screen.ts'

function endpointsOf(row: Row, free: HashMap.HashMap<ItemId, InventoryItem>) {
	const listeners = Array.filter(
		row.listeners,
		listener => Option.isSome(listener.port) && !Option.contains(listener.address, 'container')
	)
	const ports = pipe(
		listeners,
		Array.dedupeWith((first, second) => Equal.equals(first.port, second.port)),
		Array.map(listener => ({
			id: listener.id,
			label: shown(listener.port, port => `:${port}`),
			target: Array.findFirst(listeners, candidate =>
				pipe(
					candidate.port,
					Equal.equals(listener.port),
					Boolean.match({onFalse: Option.none, onTrue: () => HashMap.get(free, candidate.id)})
				)
			)
		}))
	)
	return {
		exposures: Array.map(row.exposures, site => ({
			id: site.id,
			label: pipe(
				site.url,
				Option.map(host),
				Option.getOrElse(() => shown(site.port, port => `:${port}`))
			),
			line: Boolean.match(site.health === 'quiet', {onFalse: () => reasonOf(site), onTrue: Function.constUndefined}),
			status: Option.getOrUndefined(Option.liftPredicate(site.health, health => health !== 'quiet')),
			url: Option.getOrUndefined(site.url)
		})),
		ports
	}
}

// A row's action IDs name the row after the action, since a menu can open on any row.
function actionId(action: string, id: string) {
	return `${action}:${id}`
}

export function splitAction(id: string) {
	return pipe(
		id,
		String.indexOf(':'),
		Option.match({
			onNone: () => ({action: id, id: ''}),
			onSome: at => ({action: String.slice(id, 0, at), id: String.slice(id, at + 1)})
		})
	)
}

export type RowMenu = {
	// The detail's icon buttons: Restart and Logs.
	readonly lead: readonly ToolbarAction[]
	// What the detail's ⋯ holds: who can reach each port and Stop, or Run now.
	readonly rest: readonly ToolbarMenuItem[]
	// The row's iPhone swipe.
	readonly swipe: Option.Option<string>
}

export function menuItems(menu: RowMenu) {
	return [...menu.lead, ...menu.rest]
}

export function freePorts(rows: readonly Row[]) {
	return HashMap.fromIterable(Array.map(availablePorts(rows), item => [item.id, item] as const))
}

// The row's ports nobody can reach yet, each with the item an exposure publishes.
function targetsOf(ports: ReturnType<typeof endpointsOf>['ports']) {
	return Array.getSomes(Array.map(ports, port => Option.map(port.target, target => ({label: port.label, target}))))
}

function reachActionName(kind: string, listener?: ItemId) {
	if (listener === undefined) return `reach-${kind}`
	return `reach-${kind}.${encodeURIComponent(listener)}`
}

// What a Reach item asks for: its kind and the listener it named, if that listener is still free.
export function reachRequest(name: string, row: Row, free: HashMap.HashMap<ItemId, InventoryItem>) {
	return pipe(
		ExposeInput.fields.kind.literals,
		Array.findFirst(kind => String.startsWith(name, `reach-${kind}.`)),
		Option.flatMap(kind =>
			pipe(
				targetsOf(endpointsOf(row, free).ports),
				Array.findFirst(port => name === reachActionName(kind, port.target.id)),
				Option.map(port => ({kind, port: port.target}))
			)
		)
	)
}

function reachOf(site: InventoryItem) {
	return pipe(
		site.publicAccess,
		Option.contains(true),
		Boolean.match({onFalse: Function.constant('tailnet' as const), onTrue: Function.constant('public' as const)})
	)
}

// What an admin can do with a row: Restart and Logs on an owned service, who can reach its port, Stop, or Run now on a job.
export function rowMenu(admin: boolean, pending: boolean, row: Row, free: HashMap.HashMap<ItemId, InventoryItem>) {
	if (!admin) return Option.none<RowMenu>()
	const item = row.item
	if (Option.contains(item.scheduled, true)) {
		const run = {
			disabled: pending || item.running,
			id: actionId('run', item.id),
			label: 'Run now',
			symbol: 'play.fill'
		} satisfies ToolbarMenuItem
		return Option.some({lead: [], rest: [run], swipe: Option.none()} satisfies RowMenu)
	}
	const owned = Option.isSome(ownerOf(item))
	const stoppable = owned && stoppableUnit(item.name)
	const lead = Boolean.match(owned, {
		onFalse: () => [],
		onTrue: () =>
			[
				{disabled: pending, id: actionId('restart', item.id), label: 'Restart', symbol: 'arrow.clockwise'},
				{disabled: pending, id: actionId('logs', item.id), label: 'Logs', symbol: 'doc.text'}
			] satisfies readonly ToolbarAction[]
	})
	const ports = endpointsOf(row, free).ports

	const targets = targetsOf(ports)
	const several = targets.length > 1
	const choices = Boolean.match(several, {
		onFalse: () => [{label: Option.none<string>(), listener: targets[0]?.target.id}],
		onTrue: () => Array.map(targets, port => ({label: Option.some(port.label), listener: port.target.id}))
	})

	const rest: readonly ToolbarMenuItem[] = [
		...Boolean.match(Array.isReadonlyArrayEmpty(ports), {
			onFalse: () =>
				Array.flatMap(ExposeInput.fields.kind.literals, kind =>
					Array.map(choices, choice => ({
						checked: !several && Array.some(row.exposures, site => reachOf(site) === kind),
						disabled: pending || choice.listener === undefined,
						id: actionId(reachActionName(kind, choice.listener), row.item.id),
						label: Array.join([`Reach: ${String.capitalize(kind)}`, ...Option.toArray(choice.label)], ' '),
						symbol: 'link'
					}))
				) satisfies readonly ToolbarMenuItem[],
			onTrue: Array.empty<ToolbarMenuItem>
		}),
		...Boolean.match(stoppable, {
			onFalse: () => [],
			onTrue: () => [
				{
					destructive: true,
					disabled: pending || !(item.active || item.running),
					id: actionId('stop', item.id),
					label: 'Stop',
					symbol: 'stop.fill'
				} satisfies ToolbarMenuItem
			]
		})
	]
	if (Array.isReadonlyArrayEmpty(lead) && Array.isReadonlyArrayEmpty(rest)) return Option.none<RowMenu>()
	return Option.some({lead, rest, swipe: Option.map(Array.head(lead), first => first.id)} satisfies RowMenu)
}

// The detail's toolbar: ⋯ for the rest, then the icon buttons.
export function actionsOf(menu: Option.Option<RowMenu>): readonly ToolbarAction[] {
	return Option.match(menu, {
		onNone: Array.empty<ToolbarAction>,
		onSome: found =>
			Boolean.match(Array.isReadonlyArrayEmpty(found.rest), {
				onFalse: () => [{id: 'more', label: 'More', menu: found.rest, symbol: 'ellipsis'} as const, ...found.lead],
				onTrue: () => found.lead
			})
	})
}

// The app's detail pane: its figures, facts, endpoints, processes and jobs.
export function appDetail(
	row: Row,
	rows: readonly Row[],
	context: {readonly free: HashMap.HashMap<ItemId, InventoryItem>; readonly menu: (row: Row) => Option.Option<RowMenu>},
	now: DateTime.Utc,
	history?: MachineHistory,
	app?: AppHour
) {
	const item = row.item
	const scheduled = Option.contains(item.scheduled, true)
	const charted = !scheduled && (item.kind === 'service' || item.kind === 'container')
	const readings = appReadings(item, history)
	const figures = appFigures(item, Option.getOrUndefined(Array.last(history?.samples ?? [])))
	const restarts = app?.restarts ?? []
	const restart = restartReason(restarts, now)

	const state = Boolean.match(item.kind === 'service' || item.kind === 'container', {
		onFalse: Function.constant(''),
		onTrue: Function.constant(item.state)
	})
	const subtitle = pipe(
		[statusLine(row, now, restart) ?? '', addressOf(row) ?? ''],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
	const jobs = Array.filter(
		rows,
		candidate =>
			item.kind === 'service' &&
			Option.contains(candidate.item.scheduled, true) &&
			candidate.item.name === String.replace(item.name, /\.service$/u, '-update.service')
	)
	const endpoints = endpointsOf(row, context.free)
	const facts = [
		...Boolean.match(Array.isReadonlyArrayNonEmpty(restarts), {
			onFalse: () => [],
			onTrue: () => [{label: 'Restarts', value: restart ?? `${restarts.length} in 1 h`}]
		}),
		...pipe(
			Array.last(restarts),
			Option.filter(() => item.running),
			Option.map(at => ({label: 'Uptime', value: durationOf(DateTime.distance(at, now))})),
			Option.toArray
		),
		...Boolean.match(scheduled, {
			onFalse: () => [],
			onTrue: () => [{label: 'Next run', value: shown(item.next, at => clockOf(at))}]
		}),
		...Boolean.match(item.kind === 'service', {onFalse: () => [], onTrue: () => [{label: 'Unit', value: item.name}]}),
		...Array.match(endpoints.ports, {
			onEmpty: () =>
				pipe(
					item.port,
					Option.map(port => ({label: 'Port', value: String.String(port)})),
					Option.toArray
				),
			onNonEmpty: ports => [
				{
					label: 'Port',
					value: pipe(
						ports,
						Array.map(port => port.label),
						Array.join(', ')
					)
				}
			]
		}),
		...Boolean.match(Array.isReadonlyArrayNonEmpty(row.exposures), {
			onFalse: () => [],
			onTrue: () => [
				{
					label: 'Exposure',
					value: pipe(
						row.exposures,
						Array.map(site => String.capitalize(reachOf(site))),
						Array.dedupe,
						Array.join(' · ')
					)
				}
			]
		})
	]
	return {
		...endpoints,
		charted,
		cpu: shown(figures.cpu, cpuPercentOf),
		facts,
		item,
		jobs: Array.map(jobs, job => ({...listItem(job, now), menu: context.menu(job)})),
		memory: shown(figures.memory, memoryOf),
		name: workloadName(item),
		processHistory: app,
		processes: pipe(
			charted,
			Boolean.match({onFalse: () => [], onTrue: () => processRows(item, now, app)}),
			Array.map(process => ({...process, trend: trendOf(now, app, process.readings)}))
		),
		readings,
		restarts,
		scheduled,
		state,
		status: Boolean.match(item.health === 'warning' && restart === undefined, {
			onFalse: () =>
				Boolean.match(item.health === 'error' || restart !== undefined, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('error' as const)
				}),
			onTrue: Function.constant('warning' as const)
		}),
		subtitle
	}
}

export function routeDepth(route: DeployRoute) {
	if (!DeployRoute.isAnyOf(['Home'])(route)) return undefined
	if (isDetail(route)) return 1
	return 0
}

export function listRoute(route: DeployRoute, missing: boolean) {
	const app = appOf(route)
	const range = selectedRange(route)
	if (app === undefined || !isDetail(route) || missing) return DeployRoute.Home({search: {range}})
	return DeployRoute.Home({search: {app, pane: 'apps', range}})
}

// The link to an app's traces in Scope, over the range on screen.
export function tracesSite(app: {readonly item: InventoryItem}, range: TimeFrame) {
	return Option.map(scopePath(app.item, range), path => ({
		id: ItemId.make('traces'),
		label: 'Traces',
		line: undefined,
		path,
		status: undefined,
		url: `https://scope.mp281x.xyz${path}`
	}))
}

// Where a row leads: the machine's is the home, any other row's the app's detail.
export function selectRoute(route: Extract<DeployRoute, {_tag: 'Home'}>, id: ItemId) {
	if (id === MACHINE) return DeployRoute.Home({search: {range: route.search.range}})
	return DeployRoute.Home({search: {...route.search, app: id, pane: 'process'}})
}

export function selectHistory(
	current: {
		readonly appHistory: AppRead
		readonly defaultApp: Option.Option<ItemId>
		readonly effectiveApp: Option.Option<AppId>
	},
	route: DeployRoute,
	inventory: InventoryRead,
	implicitDetailVisible: boolean
) {
	const rows = rowsOf(inventory)
	const defaultApp = pipe(
		current.defaultApp,
		Option.filter(id => !absenceConfirmed(inventory, id)),
		Option.orElse(() =>
			pipe(
				rows,
				Array.findFirst(row => !Option.contains(row.item.scheduled, true)),
				Option.map(row => row.item.id)
			)
		)
	)
	const target = appOf(route) ?? Option.getOrUndefined(defaultApp)
	const effectiveApp = Boolean.match(routeDepth(route) !== undefined && (implicitDetailVisible || isDetail(route)), {
		onFalse: Option.none,
		onTrue: () =>
			pipe(
				rows,
				Array.findFirst(row => row.item.id === target),
				Option.flatMap(row => ownerOf(row.item))
			)
	})
	return {
		appHistory: pipe(
			current.effectiveApp,
			Equal.equals(effectiveApp),
			Boolean.match({onFalse: () => AsyncResult.initial(), onTrue: () => current.appHistory})
		),
		defaultApp,
		effectiveApp,
		implicitDetailVisible,
		inventory
	}
}

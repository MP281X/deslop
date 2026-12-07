import {Array, DateTime, Equal, Function, HashMap, Option, String, pipe} from 'effect'

import type {ToolbarActionOptions, ToolbarMenuItemOptions} from '@deslop/components/model'
import {ageOf, inZone, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, isDetail, scopePath} from '#reads'

import {ReachInput} from '#exposures/contract.ts'
import {reachKinds} from '#exposures/screen.ts'
import {ItemId} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {host, shown, reasonOf, statusLine, addressOf, listItem, ownerOf} from '#inventory/screen.ts'
import {availablePorts, workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import type {AppHour, MachineHistory} from '#metrics/contract.ts'
import {appFigures, appReadings, cpuPercentOf, memoryOf, restartReason} from '#metrics/screen.ts'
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
				Equal.equals(candidate.port, listener.port) ? HashMap.get(free, candidate.id) : Option.none()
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
			line: site.health === 'quiet' ? undefined : reasonOf(site),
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
	readonly lead: readonly ToolbarActionOptions[]
	// What the detail's ⋯ holds: who can reach each port.
	readonly rest: readonly ToolbarMenuItemOptions[]
	// The detail's icon buttons: Restart, which only the detail offers, and Logs.
	readonly restart: readonly ToolbarActionOptions[]
}

// A row's own menu: everything the detail offers but Restart.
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

function reachActionName(kind: string, listener: Option.Option<ItemId>) {
	return Option.match(listener, {
		onNone: () => `reach-${kind}`,
		onSome: id => `reach-${kind}.${encodeURIComponent(id)}`
	})
}

// What a Reach item asks for: its kind and the listener it named, if that listener is still free and can be reached that way.
export function reachRequest(name: string, row: Row, free: HashMap.HashMap<ItemId, InventoryItem>) {
	return pipe(
		ReachInput.fields.kind.literals,
		Array.findFirst(kind => String.startsWith(name, `reach-${kind}.`)),
		Option.flatMap(kind =>
			pipe(
				targetsOf(endpointsOf(row, free).ports),
				Array.findFirst(
					port =>
						name === reachActionName(kind, Option.some(port.target.id)) && Array.contains(reachKinds(port.target), kind)
				),
				Option.map(port => ({kind, port: port.target}))
			)
		)
	)
}

function reachOf(site: InventoryItem) {
	return Option.contains(site.publicAccess, true) ? ('public' as const) : ('tailnet' as const)
}

// What an admin can do with an owned service: Restart, Logs and who can reach its port.
export function rowMenu(
	state: {readonly admin: boolean; readonly pending: boolean},
	row: Row,
	free: HashMap.HashMap<ItemId, InventoryItem>
) {
	if (!state.admin || Option.contains(row.item.scheduled, true)) return Option.none<RowMenu>()
	const owned = Option.isSome(ownerOf(row.item))
	const ports = endpointsOf(row, free).ports

	const targets = targetsOf(ports)
	const several = targets.length > 1
	const choices = several
		? Array.map(targets, port => ({label: Option.some(port.label), target: Option.some(port.target)}))
		: [{label: Option.none<string>(), target: Option.fromUndefinedOr(targets[0]?.target)}]

	const rest: readonly ToolbarMenuItemOptions[] = Array.isReadonlyArrayEmpty(ports)
		? Array.empty<ToolbarMenuItemOptions>()
		: Array.flatMap(ReachInput.fields.kind.literals, kind =>
				Array.flatMap(choices, choice => {
					const checked = !several && Array.some(row.exposures, site => reachOf(site) === kind)
					// Public is offered only for a listener whose app has Auth.
					if (
						kind === 'public' &&
						!checked &&
						!Option.exists(choice.target, target => Array.contains(reachKinds(target), kind))
					) {
						return []
					}
					return [
						{
							checked,
							disabled: state.pending || Option.isNone(choice.target),
							id: actionId(
								reachActionName(
									kind,
									Option.map(choice.target, target => target.id)
								),
								row.item.id
							),
							label: Array.join([`Reach: ${String.capitalize(kind)}`, ...Option.toArray(choice.label)], ' '),
							symbol: 'link'
						} satisfies ToolbarMenuItemOptions
					]
				})
			)
	const restart: readonly ToolbarActionOptions[] = owned
		? [{disabled: state.pending, id: actionId('restart', row.item.id), label: 'Restart', symbol: 'arrow.clockwise'}]
		: Array.empty<ToolbarActionOptions>()
	const lead: readonly ToolbarActionOptions[] = owned
		? [{disabled: state.pending, id: actionId('logs', row.item.id), label: 'Logs', symbol: 'doc.text'}]
		: Array.empty<ToolbarActionOptions>()
	if (!owned && Array.isReadonlyArrayEmpty(rest)) return Option.none<RowMenu>()
	return Option.some({lead, rest, restart} satisfies RowMenu)
}

// The detail's toolbar: ⋯ for the rest, then the icon buttons.
export function actionsOf(menu: Option.Option<RowMenu>): readonly ToolbarActionOptions[] {
	return Option.match(menu, {
		onNone: Array.empty<ToolbarActionOptions>,
		onSome: found =>
			Array.isReadonlyArrayEmpty(found.rest)
				? [...found.restart, ...found.lead]
				: [{id: 'more', label: 'More', menu: found.rest, symbol: 'ellipsis'} as const, ...found.restart, ...found.lead]
	})
}

// The facts under an app's figures: restarts, uptime, next run, unit, ports and exposure.
function appFacts(
	row: Row,
	context: {
		readonly endpoints: ReturnType<typeof endpointsOf>
		readonly now: DateTime.Utc
		readonly restarts: readonly DateTime.Utc[]
	}
) {
	const item = row.item
	const restart = restartReason(context.restarts, context.now)
	const scheduled = Option.contains(item.scheduled, true)
	return [
		...(Array.isReadonlyArrayNonEmpty(context.restarts)
			? [{label: 'Restarts', line: Option.none(), value: restart ?? `${context.restarts.length} in 1 h`}]
			: []),
		...pipe(
			Array.last(context.restarts),
			Option.filter(() => item.running),
			Option.map(at => ({label: 'Uptime', line: Option.none(), value: durationOf(DateTime.distance(at, context.now))})),
			Option.toArray
		),
		...(scheduled
			? [{label: 'Next run', line: Option.none(), value: shown(item.next, at => inZone(at, 'minute'))}]
			: []),
		...(item.kind === 'service' ? [{label: 'Unit', line: Option.none(), value: item.name}] : []),
		...Array.match(context.endpoints.ports, {
			onEmpty: () =>
				pipe(
					item.port,
					Option.map(port => ({label: 'Port', line: Option.none(), value: String.String(port)})),
					Option.toArray
				),
			onNonEmpty: ports => [
				{
					label: 'Port',
					line: Option.none(),
					value: pipe(
						ports,
						Array.map(port => port.label),
						Array.join(', ')
					)
				}
			]
		}),
		...(Array.isReadonlyArrayNonEmpty(row.exposures)
			? [
					{
						label: 'Exposure',
						line: Option.none(),
						value: pipe(
							row.exposures,
							Array.map(site => String.capitalize(reachOf(site))),
							Array.dedupe,
							Array.join(' · ')
						)
					}
				]
			: [])
	]
}

// A warning stays a warning until a restart is recorded; an error or a restart marks the app.
function appStatus(
	item: InventoryItem,
	context: {readonly now: DateTime.Utc; readonly restarts: readonly DateTime.Utc[]}
) {
	const restart = restartReason(context.restarts, context.now)
	if (item.health === 'warning' && restart === undefined) return 'warning' as const
	if (item.health === 'error' || restart !== undefined) return 'error' as const
	return undefined
}

// The app's detail pane: its figures, facts, endpoints, processes and jobs.
export function appDetail(
	row: Row,
	rows: readonly Row[],
	context: {
		readonly free: HashMap.HashMap<ItemId, InventoryItem>
		readonly menu: (row: Row) => Option.Option<RowMenu>
		// The process picked in the tree, whose readings the charts show instead of the whole service's.
		readonly process: Option.Option<string>
	},
	now: DateTime.Utc,
	history: Option.Option<MachineHistory>,
	app: Option.Option<AppHour>
) {
	const item = row.item
	const scheduled = Option.contains(item.scheduled, true)
	const charted = !scheduled && (item.kind === 'service' || item.kind === 'container')
	const readings = appReadings(item, history)
	const figures = appFigures(
		item,
		Option.flatMap(history, found => Array.last(found.samples))
	)
	const restarts = Option.match(app, {onNone: Array.empty<DateTime.Utc>, onSome: found => found.restarts})

	const state = item.kind === 'service' || item.kind === 'container' ? item.state : ''
	const subtitle = pipe(
		[statusLine(row, now, Option.none()), addressOf(row)],
		Array.getSomes,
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
	const processes = Array.map(charted ? processRows(item, now, app) : [], process => ({
		...process,
		trend: trendOf(now, app, process.readings)
	}))
	return {
		...endpoints,
		charted,
		cpu: shown(figures.cpu, cpuPercentOf),
		facts: appFacts(row, {endpoints, now, restarts}),
		focus: Option.getOrUndefined(
			Array.findFirst(processes, process => Option.contains(context.process, process.track))
		),
		item,
		jobs: Array.map(jobs, job => ({
			...listItem(job, now, Option.none(), Option.none(), Option.none()),
			menu: context.menu(job)
		})),
		lastRestart: Option.getOrUndefined(
			Option.map(app, () =>
				Option.match(Array.last(restarts), {
					onNone: Function.constant('No restart in the last hour'),
					onSome: at => {
						const age = ageOf(at, now)
						if (age === 'now') return 'Restarted just now'
						return `Restarted ${age} ago`
					}
				})
			)
		),
		memory: shown(figures.memory, memoryOf),
		name: workloadName(item),
		processHistory: app,
		processes,
		readings,
		restarts,
		scheduled,
		state,
		status: appStatus(item, {now, restarts}),
		subtitle
	}
}

// Home is 0, a service or the worker 1, and a job opened from a service 2.
export function routeDepth(route: DeployRoute) {
	if (!DeployRoute.isAnyOf(['Home'])(route)) return Option.none<number>()
	if (!isDetail(route)) return Option.some(0)
	if (Option.isSome(route.search.from)) return Option.some(2)
	return Option.some(1)
}

// Back from a job is the service it was opened from, from a service the list.
export function listRoute(route: DeployRoute, state: {readonly missing: boolean}) {
	if (!DeployRoute.isAnyOf(['Home'])(route)) return DeployRoute.Home({search: {}})
	if (Option.isNone(route.search.app) || !isDetail(route) || state.missing) {
		return DeployRoute.Home({search: {range: route.search.range}})
	}
	if (Option.isSome(route.search.from)) {
		return DeployRoute.Home({search: {app: route.search.from, pane: Option.some('process'), range: route.search.range}})
	}
	return DeployRoute.Home({search: {app: route.search.app, pane: Option.some('apps'), range: route.search.range}})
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

// Where a row leads: its own detail, the worker's too; a job opened from its service's detail remembers the service for Back.
export function selectRoute(route: Extract<DeployRoute, {_tag: 'Home'}>, id: ItemId, rows: readonly Row[]) {
	const from = pipe(
		Option.all([
			Array.findFirst(rows, row => row.item.id === id),
			Array.findFirst(rows, row => Option.contains(route.search.app, row.item.id))
		]),
		Option.filter(
			found =>
				Option.contains(found[0].item.scheduled, true) &&
				found[0].item.name === String.replace(found[1].item.name, /\.service$/u, '-update.service')
		),
		Option.flatMap(() => route.search.app)
	)
	return DeployRoute.Home({
		search: {app: Option.some(id), from, pane: Option.some('process'), range: route.search.range}
	})
}

import {Number, Array, DateTime, Equal, Function, HashMap, Option, String, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {durationOf, inZone, percentOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {CommandControl, ToolbarAction} from '@deslop/components/model'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, isDetail, scopePath} from '#reads'

import {ItemId} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {host, shown, reasonOf, statusLine} from '#inventory/screen.ts'
import {availablePorts, ownerOf, workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import type {Sample} from '#metrics/contract.ts'
import {appCpu, restartReason} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'
import {processRows} from '#processes/screen.ts'

function reachOf(site: InventoryItem) {
	return Option.contains(site.publicAccess, true) ? ('public' as const) : ('tailnet' as const)
}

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
			// A bare number: the colon belongs inside an address.
			label: shown(listener.port, port => `${port}`),
			port: listener.port,
			// Who reaches the port now, when it is exposed.
			reach: pipe(
				row.exposures,
				Array.findFirst(site => Equal.equals(site.port, listener.port)),
				Option.map(reachOf)
			),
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
				Option.getOrElse(() => shown(site.port, port => `Port ${port}`))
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
			onSome: at => ({action: String.slice(id, 0, at), id: String.slice(id, Number.increment(at))})
		})
	)
}

export type RowMenu = {
	readonly lead: readonly CommandControl[]
	// What the detail's ⋯ holds after Restart: Expose, for each port nobody can reach yet.
	readonly rest: readonly CommandControl[]
	// The detail's icon buttons: Restart, which only the detail offers, and Logs.
	readonly restart: readonly CommandControl[]
}

export function freePorts(rows: readonly Row[]) {
	return HashMap.fromIterable(Array.map(availablePorts(rows), item => Tuple.make(item.id, item)))
}

// The row's ports nobody can reach yet, each with the item an exposure publishes.
function targetsOf(ports: ReturnType<typeof endpointsOf>['ports']) {
	return Array.getSomes(Array.map(ports, port => Option.map(port.target, target => ({label: port.label, target}))))
}

function exposeActionName(id: ItemId) {
	return `expose.${encodeURIComponent(id)}`
}

// The port an Expose item asks for: the listener it named, if that listener is still free.
export function exposeRequest(name: string, row: Row, free: HashMap.HashMap<ItemId, InventoryItem>) {
	return pipe(
		targetsOf(endpointsOf(row, free).ports),
		Array.findFirst(port => name === exposeActionName(port.target.id)),
		Option.map(Struct.get('target'))
	)
}

// What an admin can do with an owned service: Restart, Logs and Expose for a port nobody can reach yet.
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
	// Only listeners nobody has published yet can be exposed: an exposed port changes only by removing its exposure first. The sheet asks who can reach it, so the menu names the port alone, and only when there are several.
	const rest = Array.map(targets, port =>
		Control.cases.Command.make({
			disabled: state.pending,
			id: actionId(exposeActionName(port.target.id), row.item.id),
			label: several ? `Expose Port ${port.label}` : 'Expose',
			symbol: Option.some('link')
		})
	)
	const restart = owned
		? [
				Control.cases.Command.make({
					disabled: state.pending,
					id: actionId('restart', row.item.id),
					label: 'Restart',
					symbol: Option.some('arrow.clockwise')
				})
			]
		: Array.empty<CommandControl>()
	const lead = owned
		? [Control.cases.Command.make({id: actionId('logs', row.item.id), label: 'Logs', symbol: Option.some('doc.text')})]
		: Array.empty<CommandControl>()
	if (!owned && Array.isReadonlyArrayEmpty(rest)) return Option.none<RowMenu>()
	return Option.some({lead, rest, restart} satisfies RowMenu)
}

// The detail's toolbar: everything a service can do in one menu, and its logs beside it. Restart is named, with the system's own glyph, because its round arrow also means refresh.
export function actionsOf(menu: Option.Option<RowMenu>) {
	return Option.match(menu, {
		onNone: Array.empty<ToolbarAction>,
		onSome: found => {
			const items = [...found.restart, ...found.rest]
			return Array.isReadonlyArrayEmpty(items)
				? found.lead
				: [Control.cases.Menu.make({id: 'more', items, label: 'More', symbol: Option.some('ellipsis')}), ...found.lead]
		}
	})
}

// What a swipe on a list row offers: Logs, which a full swipe opens, then Expose. Restart stays in the detail.
export function swipeOf(menu: Option.Option<RowMenu>) {
	return Option.match(menu, {onNone: Array.empty<CommandControl>, onSome: found => [...found.lead, ...found.rest]})
}

type Fact = {
	// The action a tap on the fact asks for, such as exposing its port.
	readonly action: Option.Option<string>
	readonly id: string
	readonly label: string
	// The moment a running count starts from, such as uptime's start: the iPhone counts it up by itself, and `value` is the count at the screen's last minute.
	readonly since: Option.Option<DateTime.Utc>
	readonly value: string
}

function fact(label: string, value: string) {
	return {action: Option.none(), id: label, label, since: Option.none(), value} satisfies Fact
}

// The facts under an app's chart: restarts, uptime, next run, unit, and each port with who can reach it.
function appFacts(
	row: Row,
	context: {
		readonly endpoints: ReturnType<typeof endpointsOf>
		// Whether a port nobody can reach yet may be exposed from its row.
		readonly exposable: boolean
		readonly now: DateTime.Utc
		readonly restartPending: boolean
		readonly restartUnavailable: boolean
		readonly restarts: readonly DateTime.Utc[]
	}
) {
	const item = row.item
	const empty = context.restartPending ? 'Reading…' : 'None in 1 h'
	const restart = restartReason(context.restarts, context.now)
	const scheduled = Option.contains(item.scheduled, true)
	const ports = context.endpoints.ports
	// An exposure of no port on the list, such as a site served elsewhere, still says who can reach it.
	const others = Array.filter(row.exposures, site => !Array.some(ports, port => Equal.equals(port.port, site.port)))
	return [
		...(Option.isSome(ownerOf(item)) && !context.restartUnavailable && Array.isReadonlyArrayEmpty(context.restarts)
			? [fact('Restarts', empty)]
			: []),
		...(Array.isReadonlyArrayNonEmpty(context.restarts)
			? [fact('Restarts', restart ?? `${context.restarts.length} in 1 h`)]
			: []),
		...pipe(
			Array.last(context.restarts),
			Option.filter(() => item.active && item.running && !context.restartUnavailable),
			Option.map(at => ({...fact('Uptime', durationOf(DateTime.distance(at, context.now))), since: Option.some(at)})),
			Option.toArray
		),
		...(scheduled
			? [
					fact(
						'Next run',
						shown(item.next, at => inZone(at, 'minute'))
					)
				]
			: []),
		...(item.kind === 'service' ? [fact('Unit', item.name)] : []),
		...Array.match(ports, {
			onEmpty: () =>
				pipe(
					item.port,
					Option.map(port => fact('Port', String.String(port))),
					Option.toArray
				),
			onNonEmpty: Array.map(port => {
				const free = Option.filter(port.target, () => context.exposable)
				const reach = pipe(
					port.reach,
					Option.map(String.capitalize),
					Option.orElse(() => Option.map(free, Function.constant('Not exposed')))
				)
				return {
					action: Option.map(free, target => actionId(exposeActionName(target.id), item.id)),
					id: `port:${port.id}`,
					label: 'Port',
					since: Option.none(),
					value: Option.match(reach, {onNone: () => port.label, onSome: found => `${port.label} · ${found}`})
				} satisfies Fact
			})
		}),
		...(Array.isReadonlyArrayNonEmpty(others)
			? [
					fact(
						'Exposure',
						pipe(
							others,
							Array.map(site => String.capitalize(reachOf(site))),
							Array.dedupe,
							Array.join(' · ')
						)
					)
				]
			: [])
	] satisfies readonly Fact[]
}

// Why the hour's processes or restarts may be missing: the one read failed, which is one problem with one Retry, or it landed but the server couldn't sample or follow the journal, each said on the section it belongs to. A loaded hour without either is whole, so an empty one means none.
function hourProblems(read: AppRead) {
	const failed = AsyncResult.isFailure(read)
	const hour = AsyncResult.value(read)
	return {
		hour: failed,
		processes: !failed && Option.exists(hour, found => Option.isSome(found.processError)),
		restarts: !failed && Option.exists(hour, found => Option.isSome(found.restartError))
	}
}

// The app's detail pane: its CPU, processes, facts and endpoints.
export function appDetail(
	row: Row,
	context: {
		// Whether a port nobody can reach yet may be exposed from its row: an admin's, on a live inventory.
		readonly exposable: boolean
		readonly free: HashMap.HashMap<ItemId, InventoryItem>
		readonly latest: Option.Option<Sample>
		readonly now: DateTime.Utc
		readonly processesCurrent: boolean
		// A Restart just sent, until the service's own state takes over.
		readonly request: Option.Option<string>
	},
	read: AppRead
) {
	const app = AsyncResult.value(read)
	const problems = hourProblems(read)
	const scheduled = Option.contains(row.item.scheduled, true)
	const charted = !scheduled && (row.item.kind === 'service' || row.item.kind === 'container')
	const endpoints = endpointsOf(row, context.free)
	return {
		charted,
		cpu: shown(appCpu(row.item, context.latest), percentOf),
		exposures: endpoints.exposures,
		facts: appFacts(row, {
			endpoints,
			exposable: context.exposable,
			now: context.now,
			restartPending: AsyncResult.isInitial(read) || Option.exists(app, Struct.get('restartPending')),
			restartUnavailable: problems.hour || problems.restarts,
			restarts: Option.match(app, {onNone: Array.empty<DateTime.Utc>, onSome: found => found.restarts})
		}),
		hourProblem: problems.hour ? Option.some('Couldn’t read the last hour') : Option.none(),
		item: row.item,
		name: workloadName(row.item),
		processProblem: charted && problems.processes ? Option.some('Couldn’t read process history') : Option.none(),
		processTitle: Option.match(row.item.processes, {
			onNone: Function.constant('Processes'),
			onSome: rows =>
				context.processesCurrent
					? `${rows.length} active · CPU / RAM`
					: `Last read · ${rows.length} processes · CPU / RAM`
		}),
		processes: charted ? processRows(row.item, context.now, app) : [],
		restartProblem: problems.restarts ? Option.some('Couldn’t read restarts') : Option.none(),
		scheduled,
		// Only what the facts don't say: the state, why it needs a look when it does, and a Restart just sent. The address is the links' own row, and a restart is the restarts' fact.
		subtitle: pipe(
			[
				...Option.toArray(context.request),
				String.capitalize(row.item.kind === 'service' || row.item.kind === 'container' ? row.item.state : ''),
				...Option.toArray(statusLine(row, context.now, Option.none()))
			],
			Array.filter(String.isNonEmpty),
			Array.join(' · '),
			Option.liftPredicate(String.isNonEmpty),
			Option.getOrUndefined
		)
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
		return DeployRoute.Home({search: {page: route.search.page, range: route.search.range}})
	}
	if (Option.isSome(route.search.from)) {
		return DeployRoute.Home({
			search: {app: route.search.from, page: route.search.page, pane: Option.some('process'), range: route.search.range}
		})
	}
	return DeployRoute.Home({
		search: {app: route.search.app, page: route.search.page, pane: Option.some('apps'), range: route.search.range}
	})
}

// The link to an app's traces in Scope, over the range on screen; none while the server names no Scope.
export function tracesSite(app: {readonly item: InventoryItem}, range: TimeFrame, scopeOrigin: Option.Option<string>) {
	return Option.map(Option.all({origin: scopeOrigin, path: scopePath(app.item, range)}), found => ({
		id: ItemId.make('traces'),
		label: 'Traces',
		line: undefined,
		path: found.path,
		status: undefined,
		url: new URL(found.path, found.origin).href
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
		search: {
			app: Option.some(id),
			from,
			page: route.search.page,
			pane: Option.some('process'),
			range: route.search.range
		}
	})
}

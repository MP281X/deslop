import type {Schema, Stream} from 'effect'
import {
	Match,
	Array,
	Equal,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	Predicate,
	Record,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'

import {AppId, ExposureName, InventoryFrame, InventoryRow, InventoryWatch, ItemId, UnitId} from './contract.ts'
import type {InventoryItem, Process, ProcessTrack, ServiceScope, Snapshot} from './contract.ts'

import {applyFrames, processTrackUsage} from '#metrics/shared.ts'
import type {HistoryFrame} from '#metrics/shared.ts'
import {programsOf} from '#processes/shared.ts'

export const CADDY_UNIT = 'deslop-deploy-caddy.service'
export const T3_CODE = AppId.make('service:user:t3code.service')

// Why a service stopped once the kernel took its memory back.
export const OUT_OF_MEMORY = 'Killed, out of memory'

// How a run ends that nothing went wrong in, such as one an update replaced.
export const STOPPED_CLEAN = 'Stopped'

type SocketAddress = {
	readonly address: InventoryItem['address']
	readonly port: InventoryItem['port']
	readonly protocol: InventoryItem['protocol']
}

// A listener 127.0.0.1 reaches: IPv4 loopback or any address, or a dual-stack wildcard (`*`), which a probe still has to answer. An IPv6-only or interface address is out of a loopback proxy's reach.
export function ipv4Reachable(address: string) {
	return Option.isSome(String.match(address, /^(?:127\.0\.0\.1|0\.0\.0\.0|\*):/u))
}

// A loopback proxy can only reach these TCP listeners, not a tailnet-interface-only socket or UDP.

function appPort(item: InventoryItem) {
	return (
		item.kind === 'port' &&
		Option.contains(item.protocol, 'tcp') &&
		Option.exists(item.port, port => port >= 1024) &&
		Option.exists(item.address, ipv4Reachable) &&
		Option.isSome(item.process) &&
		!Option.exists(item.port, port => Array.contains([5353, 5355], port)) &&
		!Option.exists(item.process, process =>
			Option.isSome(String.match(process, /^(?:ssh|cloudflared|tailscaled|caddy)$/u))
		)
	)
}

export function important(item: InventoryItem) {
	if (item.health === 'error') return true
	if (item.kind === 'exposure') return Option.contains(item.owned, true) || Option.contains(item.publicAccess, true)
	if (item.kind === 'container') {
		return item.active
	}
	if (item.kind === 'port') return appPort(item)
	if (item.kind !== 'service') return false
	if (Option.isSome(String.match(item.name, /^(?:deslop-|preview-|t3code)/u))) return true
	// An idle timer target stays in Jobs between runs. Hide routine packaged services.
	return (
		Option.contains(item.scope, 'user') &&
		(item.active || Option.contains(item.scheduled, true)) &&
		!Option.contains(item.packaged, true)
	)
}

function serviceUnit(item: InventoryItem) {
	if (item.kind === 'service') return Option.getOrElse(item.unit, () => item.name)
	return UnitId.make(item.name)
}

export function itemOwner(item: InventoryItem) {
	if (item.kind === 'container') {
		return AppId.make(
			`container:${pipe(Array.last(String.split(item.id, 'docker:')), Option.getOrElse(Function.constant('')), String.slice(0, 12))}`
		)
	}
	return AppId.make(`service:${Option.getOrElse(item.scope, Function.constant('system'))}:${serviceUnit(item)}`)
}

// Only a service Deploy owns can be managed.
export function ownerOf(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true)) return Option.none()
	return Option.some(itemOwner(item))
}

// Matched once, at load: a redraw names every row, so building the match per name would cost more than the name.
const nameOf = pipe(
	Match.type<InventoryItem>(),
	Match.when({kind: 'port'}, port => Option.getOrElse(port.process, () => port.name)),
	Match.when({kind: 'service', name: 't3code.service'}, Function.constant('T3 Code')),
	Match.when({kind: 'container', name: String.startsWith('deslop-')}, container =>
		String.replace(String.slice(container.name, 7), /-[0-9]+$/u, '')
	),
	Match.when({name: String.startsWith('preview-')}, preview =>
		pipe(
			preview.detail,
			String.match(/@deslop\/(?<app>[a-z0-9-]+)/u),
			Option.match({
				onNone: () => `Preview ${String.replace(String.slice(preview.name, 8), /\.service$/u, '')}`,
				onSome: match => `${match.groups?.['app']} preview`
			})
		)
	),
	Match.orElse(other => String.replaceAll(other.name, /^deslop-|\.service$/gu, ''))
)

// Kept with the item: sorting a long list asks for the same name again and again.
const names = new WeakMap<InventoryItem, string>()

export function workloadName(item: InventoryItem) {
	const known = names.get(item)
	if (Predicate.isNotUndefined(known)) return known
	const name = pipe(
		nameOf(item),
		String.replaceAll(/\b(?<short>[a-f0-9]{7})[a-f0-9]+\b/giu, '$<short>'),
		String.replaceAll(/\b(?=[a-z0-9]{10,}\b)(?=[a-z0-9]*[0-9])(?<short>[a-z0-9]{7})[a-z0-9]+\b/giu, '$<short>')
	)
	names.set(item, name)
	return name
}

function socket(binding: SocketAddress) {
	const loopback = Option.exists(binding.address, ipv4Reachable)
	return Tuple.make(binding.protocol, binding.port, loopback, loopback ? Option.some('') : binding.address)
}

// A service's unit under its manager: a user and a system unit may share a name.
function unitKey(scope: Option.Option<ServiceScope>, unit: UnitId) {
	return `${Option.getOrElse(scope, Function.constant('system'))}:${unit}`
}

export function workloads(items: readonly InventoryItem[]) {
	const listeners = Array.filter(items, item => item.kind === 'port')
	const byUnit = Array.groupBy(listeners, listener =>
		Option.match(listener.unit, {
			onNone: Function.constant('none'),
			onSome: unit => `unit:${unitKey(listener.scope, unit)}`
		})
	)
	const bySocket = HashMap.fromIterable(
		Array.map(
			Array.reverse(Array.filter(listeners, listener => !Option.contains(listener.address, 'container'))),
			listener => Tuple.make(socket(listener), listener)
		)
	)
	const grouped = pipe(
		items,
		Array.filter(item => item.kind === 'service' || item.kind === 'container'),
		Array.map(item => {
			const attached = byUnit[`unit:${unitKey(item.scope, serviceUnit(item))}`] ?? []
			const bindings = pipe(
				item.bindings,
				Option.getOrElse(Array.empty),
				Array.map(binding => ({
					...item,
					...pipe(
						bySocket,
						HashMap.get(
							socket({
								address: Option.some(binding.address),
								port: Option.some(binding.port),
								protocol: Option.some(binding.protocol)
							})
						),
						Option.getOrElse(() => ({}))
					),
					address: Option.some(binding.address),
					bindings: Option.some([]),
					id: ItemId.make(`${item.id}:port:${binding.address}`),
					kind: 'port' as const,
					port: Option.some(binding.port),
					process: Option.some(item.name),
					protocol: Option.some(binding.protocol),
					unit: pipe(
						item,
						Option.liftPredicate(owner => owner.kind === 'service'),
						Option.map(serviceUnit)
					),
					url: Option.none<string>()
				}))
			)
			return {item, listeners: [...attached, ...bindings]}
		})
	)
	const services = HashSet.fromIterable(
		pipe(
			grouped,
			Array.filter(row => row.item.kind === 'service'),
			Array.map(row => unitKey(row.item.scope, serviceUnit(row.item)))
		)
	)
	const represented = HashSet.fromIterable(
		Array.flatMap(grouped, row =>
			pipe(
				row.listeners,
				Array.filter(binding => !Option.contains(binding.address, 'container')),
				Array.map(binding => socket({address: binding.address, port: binding.port, protocol: binding.protocol}))
			)
		)
	)
	const loose = Array.filter(
		listeners,
		listener =>
			!Option.exists(listener.unit, unit => HashSet.has(services, unitKey(listener.scope, unit))) &&
			(Option.contains(listener.address, 'container') || !HashSet.has(represented, socket(listener)))
	)
	const rows = [...grouped, ...Array.map(loose, item => ({item, listeners: [item]}))]
	const exposures = [
		...Array.filter(items, item => item.kind === 'exposure' && Option.contains(item.owned, true)),
		...Array.filter(items, item => item.kind === 'exposure' && !Option.contains(item.owned, true))
	]
	const exposuresBySocket = pipe(
		exposures,
		Array.map((item, index) => ({index, item})),
		Array.groupBy(entry => `${Option.getOrElse(entry.item.port, Function.constant(0))}`)
	)
	const visible = pipe(
		rows,
		Array.map(row => {
			const exposed = pipe(
				Array.flatMap(
					Array.dedupe(
						pipe(
							row.listeners,
							Array.filter(
								listener =>
									Option.isSome(listener.port) &&
									Option.contains(listener.protocol, 'tcp') &&
									Option.exists(listener.address, ipv4Reachable)
							),
							Array.map(Struct.get('port')),
							Array.getSomes
						)
					),
					port => exposuresBySocket[`${port}`] ?? []
				),
				Array.sortWith(Struct.get('index'), Order.Number),
				Array.map(Struct.get('item'))
			)
			return {
				...row,
				exposures: Array.dedupeWith(
					[
						...pipe(
							row.item.links,
							Option.getOrElse(Array.empty),
							Array.map(url => ({
								...row.item,
								id: ItemId.make(`${row.item.id}:url:${url}`),
								kind: 'exposure' as const,
								name: ExposureName.make(row.item.name),
								owned: Option.some(false),
								publicAccess: Option.some(true),
								url: Option.some(url)
							}))
						),
						...exposed
					],
					(a: InventoryItem, b: InventoryItem) =>
						Equal.equals(a.url, b.url) && Equal.equals(a.publicAccess, b.publicAccess)
				)
			}
		}),
		// Only a row the page shows represents its exposures; one linked to a hidden row keeps its own.
		Array.filter(
			row =>
				important(row.item) &&
				(row.item.kind !== 'port' ||
					(Option.contains(row.item.http, true) &&
						Option.isSome(row.item.process) &&
						!Option.contains(row.item.process, 'node')))
		)
	)
	const linkedIds = HashSet.fromIterable(Array.flatMap(visible, row => Array.map(row.exposures, Struct.get('id'))))
	const linkedUrls = HashSet.fromIterable(Array.flatMap(visible, row => Array.map(row.exposures, Struct.get('url'))))
	const remaining = pipe(
		exposures,
		Array.filter(item => !HashSet.has(linkedIds, item.id) && !HashSet.has(linkedUrls, item.url)),
		Array.map(item => ({exposures: [item], item, listeners: []})),
		Array.filter(row => important(row.item))
	)
	return Array.map([...visible, ...remaining], row => {
		if (row.item.kind === 'container') return row
		const candidates = pipe(
			row.listeners,
			Array.filter(item => appPort(item) && Option.contains(item.http, true)),
			Array.sort(
				pipe(
					Option.makeOrder(Order.Number),
					Order.mapInput((item: InventoryItem) => item.port),
					Order.combine(Order.mapInput(Option.makeOrder(Order.String), (item: InventoryItem) => item.address))
				)
			),
			Array.dedupeWith((a, b) => Option.makeEquivalence<number>((x, y) => x === y)(a.port, b.port))
		)
		const hasUi = Array.some(candidates, candidate => Option.contains(candidate.ui, true))
		const exposedPorts = HashSet.fromIterable(Array.getSomes(Array.map(row.exposures, Struct.get('port'))))
		return {
			...row,
			listeners: Array.filter(
				candidates,
				listener =>
					!hasUi ||
					Option.contains(listener.ui, true) ||
					Option.exists(listener.port, port => HashSet.has(exposedPorts, port))
			)
		}
	})
}

// A row before the server says what it runs.
export type Row = Omit<Schema.Struct.Type<typeof InventoryRow.fields>, 'programs'>

export function healthRank(row: Row) {
	if (row.item.health === 'error') return 0
	if (row.item.health === 'warning') return 1
	return 2
}

// Problems first, then by name, on the page and in list_apps alike: a row keeps its place while its memory drifts.
export const rowOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Order.String, (row: Row) => String.toLowerCase(workloadName(row.item)))),
	Order.combine(Order.mapInput(Order.String, (row: Row) => row.item.id))
)

// The workloads the list shows, by the name their history is kept under.
export function listedApps(items: readonly InventoryItem[]) {
	return HashSet.fromIterable(
		pipe(
			items,
			Array.filter(item => (item.kind === 'service' || item.kind === 'container') && important(item)),
			Array.map(itemOwner)
		)
	)
}

export function machineHost(items: readonly InventoryItem[]) {
	return pipe(
		items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(Struct.get('hostname'))
	)
}

// What the list says beside its rows.
export function listStatus(snapshot: Snapshot) {
	return {host: machineHost(snapshot.items), sources: snapshot.sources, time: snapshot.time}
}

// Each workload with the processes it runs now.
export function attachProcesses(items: readonly InventoryItem[], records: readonly {owner: AppId; process: Process}[]) {
	const owners = Array.groupBy(records, Struct.get('owner'))
	return Array.map(items, item => ({
		...item,
		processes: Option.some(
			processTrackUsage(
				Array.map(
					item.kind === 'service' || item.kind === 'container' ? (owners[itemOwner(item)] ?? []) : [],
					Struct.get('process')
				)
			)
		)
	}))
}

// A container's addresses and ports are copies of it, with its processes.
function withoutProcesses(item: InventoryItem) {
	return {...item, processes: Option.none()}
}

// A row of the list as a screen receives it: the programs an app runs, never its processes, which stay on the server.
export function listRow(row: Row) {
	return InventoryRow.make({
		exposures: Array.map(row.exposures, withoutProcesses),
		item: withoutProcesses(row.item),
		listeners: Array.map(row.listeners, withoutProcesses),
		programs: programsOf(Option.getOrElse(row.item.processes, Array.empty<ProcessTrack>))
	})
}

// The rows by id, each the very row held before while it still says the same, so only what changed is sent.
export function steadyRows(rows: readonly Row[], held: HashMap.HashMap<ItemId, InventoryRow>) {
	return HashMap.fromIterable(
		Array.map(rows, row => {
			const next = listRow(row)
			return Tuple.make(
				row.item.id,
				pipe(
					HashMap.get(held, row.item.id),
					Option.filter(Equal.equals(next)),
					Option.getOrElse(() => next)
				)
			)
		})
	)
}

export function packInventory(frame: HistoryFrame<ItemId, InventoryRow, InventoryFrame['status']>) {
	return InventoryFrame.make({...frame, upsert: Array.map(frame.upsert, row => row[1])})
}

export function inventoryFrames<E, R>(source: Stream.Stream<InventoryFrame, E, R>) {
	return applyFrames(source, {
		empty: Array.empty<InventoryRow>,
		update: (rows, frame) => {
			if (Array.isReadonlyArrayEmpty(frame.upsert) && Array.isReadonlyArrayEmpty(frame.remove)) return rows
			const replaced = HashSet.fromIterable([...frame.remove, ...Array.map(frame.upsert, row => row.item.id)])
			return Array.sort([...Array.filter(rows, row => !HashSet.has(replaced, row.item.id)), ...frame.upsert], rowOrder)
		},
		value: (rows, frame) => InventoryWatch.make({...frame.status, rows})
	})
}

// Each app's history name, keyed the way its samples are: `service:<scope>:<unit>` or `container:<short id>`, named as the page's rows name it.
export function ownerNames(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.filter(item => item.kind === 'service' || item.kind === 'container'),
		Record.fromIterableWith((item: InventoryItem) => Tuple.make(itemOwner(item), workloadName(item)))
	)
}

// The name a person knows it by: `Trips` for `deslop-trips`.
export function workloadTitle(item: InventoryItem) {
	const name = workloadName(item)
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, name)) ?? name
}

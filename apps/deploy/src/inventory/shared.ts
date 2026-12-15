import {
	Match,
	Array,
	Equal,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	Record,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AppId, ExposureName, ItemId, LogLine, UnitId, LOG_CHARS, LOG_LINES} from './contract.ts'
import type {InventoryItem, ServiceScope, Snapshot, LogFrame} from './contract.ts'

export const CADDY_UNIT = 'deslop-deploy-caddy.service'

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
	// A running user service is an app unless a system package installed it.
	return Option.contains(item.scope, 'user') && item.active && !Option.contains(item.packaged, true)
}

function httpPorts(items: readonly InventoryItem[]) {
	return pipe(
		items,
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

// The app a row restarts and charts: only a service Deploy owns has one.
export function ownerOf(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true)) return Option.none()
	return Option.some(itemOwner(item))
}

export function workloadName(item: InventoryItem) {
	return pipe(
		Match.value(item),
		Match.when({kind: 'port'}, port => Option.getOrElse(port.process, () => port.name)),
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
		Match.orElse(other => String.replaceAll(other.name, /^deslop-|\.service$/gu, '')),
		String.replaceAll(/\b(?<short>[a-f0-9]{7})[a-f0-9]+\b/giu, '$<short>'),
		String.replaceAll(/\b(?=[a-z0-9]{10,}\b)(?=[a-z0-9]*[0-9])(?<short>[a-z0-9]{7})[a-z0-9]+\b/giu, '$<short>')
	)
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
		const candidates = httpPorts(row.listeners)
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

export type Row = ReturnType<typeof workloads>[number]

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

export function availablePorts(rows: readonly Row[]) {
	return httpPorts(
		Array.flatMap(rows, row =>
			pipe(
				row.listeners,
				Array.filter(
					listener =>
						Option.exists(listener.port, port => port >= 1024) &&
						(!Array.some(row.listeners, candidate => Option.contains(candidate.ui, true)) ||
							Option.contains(listener.ui, true)) &&
						!Option.exists(row.item.links, Array.isReadonlyArrayNonEmpty) &&
						!Array.some(row.exposures, exposure => Equal.equals(exposure.port, listener.port))
				),
				Array.map(listener => ({...listener, process: Option.some(workloadName(row.item))}))
			)
		)
	)
}

// Each app's history name, keyed the way its samples are: `service:<scope>:<unit>` or `container:<short id>`, named as the page's rows name it.
export function ownerNames(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.filter(item => item.kind === 'service' || item.kind === 'container'),
		Record.fromIterableWith((item: InventoryItem) => Tuple.make(itemOwner(item), workloadName(item)))
	)
}

// A reconnect replaces the window. Repeated lines keep distinct keys as the oldest ones roll out.
export function logLines(previous: readonly LogLine[], frame: LogFrame) {
	const fresh = Array.map(frame.lines, (text, index) => LogLine.make({key: `${frame.revision}:${index}`, text}))
	const lines = Array.takeRight(frame.revision === 0 ? fresh : [...previous, ...fresh], LOG_LINES)
	return Array.drop(
		lines,
		pipe(
			lines,
			Array.scanRight(0, (total, line) => total + line.text.length),
			Array.countBy(size => size > LOG_CHARS)
		)
	)
}

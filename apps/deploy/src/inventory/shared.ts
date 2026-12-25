import {Array, Option, Order, Record, String, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'

import {AppId} from './contract.ts'
import type {InventoryItem, Snapshot} from './contract.ts'

export const CADDY_UNIT = 'deslop-deploy-caddy.service'

// Why a service stopped once the kernel took its memory back.
export const OUT_OF_MEMORY = 'Killed, out of memory'

// How a run ends that nothing went wrong in, such as one an update replaced.
export const STOPPED_CLEAN = 'Stopped'

// A listener 127.0.0.1 reaches: IPv4 loopback or any address, or a dual-stack wildcard (`*`), also written as IPv6 (`[::ffff:127.0.0.1]`) or bound to an interface (`127.0.0.1%lo`). An IPv6-only or interface address is out of a loopback proxy's reach.
export function ipv4Reachable(address: string) {
	return Option.isSome(String.match(address, /^\[?(?:::ffff:)?(?:127\.0\.0\.1|0\.0\.0\.0|\*)(?:%[^\]:]+)?\]?:/u))
}

// A service that is always listed, whatever it does.
export function alwaysListed(name: string) {
	return Option.isSome(String.match(name, /^(?:deslop-|t3code)/u))
}

export function important(item: InventoryItem) {
	if (item.failed) return true
	if (item.kind === 'container') return item.active
	// An idle timer target stays in Jobs between runs. Hide routine packaged services.
	return alwaysListed(item.name) || ((item.active || item.scheduled) && !item.packaged)
}

// The key its samples are stored under: `service:<scope>:<unit>` or `container:<short id>`.
export function itemOwner(item: InventoryItem) {
	return AppId.make(item.kind === 'container' ? String.replace(item.id, 'docker:', 'container:') : `service:${item.id}`)
}

export function workloadName(item: InventoryItem) {
	if (item.name === 't3code.service') return 'T3 Code'
	return pipe(
		item.name,
		String.replaceAll(/^deslop-|\.service$/gu, ''),
		String.replaceAll(/\b(?<short>[a-f0-9]{7})[a-f0-9]+\b/giu, '$<short>'),
		String.replaceAll(/\b(?=[a-z0-9]{10,}\b)(?=[a-z0-9]*[0-9])(?<short>[a-z0-9]{7})[a-z0-9]+\b/giu, '$<short>')
	)
}

// The services and containers worth a tile, each with its public address, which stays its own while it is down.
export function workloads(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.filter(important),
		Array.map(item => ({item, site: Array.findFirst(snapshot.exposures, site => Option.contains(item.app, site.name))}))
	)
}

export type Row = Array.ReadonlyArray.Infer<ReturnType<typeof workloads>>

export function healthRank(row: Row) {
	return row.item.failed ? 0 : 1
}

// Problems first, then by name, on the page and in list_apps alike: a row keeps its place while its memory drifts.
export const rowOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Order.String, row => String.toLowerCase(workloadName(row.item)))),
	Order.combine(Order.mapInput(Order.String, row => row.item.id))
)

// The name its tile gives it: `Trips` for `deslop-trips`.
export function workloadTitle(item: InventoryItem) {
	if (item.name === CADDY_UNIT) return 'Proxy'
	const name = workloadName(item)
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, name)) ?? name
}

// Every word an agent may ask for it by: its name, its unit or container and what its tile is called. Its id is none, or every service would answer to "user".
export function wordsOf(item: InventoryItem) {
	return Array.map([workloadName(item), item.name, workloadTitle(item)], String.toLowerCase)
}

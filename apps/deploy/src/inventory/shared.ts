import {Match, Array, Function, Option, Order, Predicate, Record, String, Tuple, pipe} from 'effect'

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
	if (item.health === 'error') return true
	if (item.kind === 'container') return item.active
	if (alwaysListed(item.name)) return true
	// An idle timer target stays in Jobs between runs. Hide routine packaged services.
	return (
		Option.contains(item.scope, 'user') &&
		(item.active || Option.contains(item.scheduled, true)) &&
		!Option.contains(item.packaged, true)
	)
}

export function itemOwner(item: InventoryItem) {
	if (item.kind === 'container') {
		return AppId.make(
			`container:${pipe(Array.last(String.split(item.id, 'docker:')), Option.getOrElse(Function.constant('')), String.slice(0, 12))}`
		)
	}
	return AppId.make(`service:${Option.getOrElse(item.scope, Function.constant('system'))}:${item.name}`)
}

// Only a service Deploy owns can be managed.
export function ownerOf(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true)) return Option.none()
	return Option.some(itemOwner(item))
}

// The Deslop app a service runs, from its unit `deslop-<app>.service`, whose name is the package's without its scope.
export function deslopApp(item: InventoryItem) {
	return pipe(
		ownerOf(item),
		Option.filter(() => Option.contains(item.scope, 'user')),
		Option.flatMap(() => String.match(item.name, /^deslop-(?<app>[a-z0-9-]+)\.service$/u)),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['app']))
	)
}

// Matched once, at load: a redraw names every row, so building the match per name would cost more than the name.
const nameOf = pipe(
	Match.type<InventoryItem>(),
	Match.when({kind: 'service', name: 't3code.service'}, Function.constant('T3 Code')),
	Match.when({kind: 'container', name: String.startsWith('deslop-')}, container =>
		String.replace(String.slice(container.name, 7), /-[0-9]+$/u, '')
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

// The services and containers worth a tile, each with its public addresses, which stay its own while it is down.
export function workloads(items: readonly InventoryItem[]) {
	return pipe(
		items,
		Array.filter(item => item.kind !== 'exposure' && important(item)),
		Array.map(item => ({
			exposures: Array.filter(
				items,
				other => other.kind === 'exposure' && Option.contains(deslopApp(item), other.name)
			),
			item
		}))
	)
}

export type Row = Array.ReadonlyArray.Infer<ReturnType<typeof workloads>>

export function healthRank(row: Row) {
	return row.item.health === 'error' ? 0 : 1
}

// Problems first, then by name, on the page and in list_apps alike: a row keeps its place while its memory drifts.
export const rowOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Order.String, row => String.toLowerCase(workloadName(row.item)))),
	Order.combine(Order.mapInput(Order.String, row => row.item.id))
)

// Each app's history name, keyed the way its samples are: `service:<scope>:<unit>` or `container:<short id>`, named as the page's rows name it.
export function ownerNames(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.filter(item => item.kind === 'service' || item.kind === 'container'),
		Record.fromIterableWith((item: InventoryItem) => Tuple.make(itemOwner(item), workloadName(item)))
	)
}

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

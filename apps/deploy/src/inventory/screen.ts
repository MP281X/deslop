import {DateTime, Duration, Array, Function, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {STATUS, inZone} from '@deslop/components/format'
import {appMarks, brandMarks, executableMark} from '@deslop/components/marks'
import type {State} from '@deslop/components/tokens'

import {DeployReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import type {InventoryRow, ItemId, InventoryItem} from './contract.ts'
import {InventoryWatch} from './contract.ts'
import {workloadTitle} from './shared.ts'
import type {Row} from './shared.ts'

const ROW_SOURCES: Readonly<Record<string, string>> = {
	docker: 'Docker',
	exposure: 'Exposures',
	peer: 'Tailnet',
	port: 'Listening ports',
	system: 'System services',
	tailscale: 'Tailscale Serve',
	user: 'User services'
}

export type InventoryRead = typeof InventoryRead.Type
export const InventoryRead = AsyncResult.Schema({error: DeployReadFailure, success: InventoryWatch})

// This part of the screen's model and the messages that fill it.
export const inventoryFields = {inventory: InventoryRead}

export const inventoryMessages = {Inventory: {result: InventoryRead}}

// Where an address is, without the port every secure one has.
export function host(url: string) {
	return pipe(
		url,
		String.replace(/^https?:\/\//u, ''),
		String.split('/'),
		Array.headNonEmpty,
		String.replace(/:443$/u, '')
	)
}

// Why an app needs a look: the failure systemd recorded, else what its detail says. A unit's detail only names it, so without a record, as in a saved list, it says no more than that it failed.
export function reasonOf(item: InventoryItem) {
	return Option.match(item.failure, {
		onNone: () => {
			if (item.kind === 'service') return STATUS.failed
			return String.isEmpty(item.detail) ? item.state : item.detail
		},
		onSome: stop => stop.reason
	})
}

export type Status = {readonly text: string; readonly tone: State}

// Who can reach an exposure, in the one word every surface gives it.
export const ACCESS = {public: 'Public', tailnet: 'Tailnet'} as const

export function accessLabel(site: InventoryItem) {
	return Option.contains(site.publicAccess, true) ? ACCESS.public : ACCESS.tailnet
}

// A job's next run, or a dash while none is planned.
export function schedule(next: Option.Option<DateTime.Utc>) {
	return Option.match(next, {
		onNone: () => ({text: '—', tone: 'inactive'}) as const,
		onSome: at => ({text: `Next ${inZone(at, 'minute')}`, tone: 'scheduled'}) as const
	})
}

// What a unit waiting out its restart after a crash says in place of Failed.
export const RESTARTING = 'Restarting'

// Whether a unit or container is between crashed runs, which it says in place of Failed.
function restarting(item: InventoryItem) {
	return item.health === 'error' && (String.endsWith(item.state, 'auto-restart') || item.state === 'restarting')
}

export function itemStatus(item: InventoryItem): Status {
	if (restarting(item)) return {text: RESTARTING, tone: 'error'}
	if (item.health === 'error') return {text: STATUS.failed, tone: 'error'}
	if (item.health === 'warning') return {text: 'Warning', tone: 'warning'}
	if (item.kind === 'exposure') return {text: 'Online', tone: 'healthy'}
	if (item.kind === 'port') return {text: 'Listening', tone: 'healthy'}
	if (String.startsWith(item.state, 'activating')) return {text: STATUS.starting, tone: 'progress'}
	if (String.startsWith(item.state, 'deactivating')) return {text: STATUS.stopping, tone: 'progress'}
	if (item.running) return {text: STATUS.running, tone: 'healthy'}
	if (Option.contains(item.scheduled, true)) return schedule(item.next)
	return {text: STATUS.stopped, tone: 'inactive'}
}

export function listItem(row: Omit<Row, 'listeners'>, now: DateTime.Utc, starts: readonly DateTime.Utc[]) {
	return {
		id: row.item.id,
		item: row.item,
		job: Option.contains(row.item.scheduled, true),
		restarts: Array.countBy(starts, at => Duration.toHours(DateTime.distance(at, now)) <= 1),
		sites: Array.getSomes(
			Array.map(row.exposures, site =>
				Option.map(site.url, url => ({access: accessLabel(site), id: site.id, label: host(url), url}))
			)
		),
		status: itemStatus(row.item),
		title: workloadTitle(row.item)
	}
}

export function rowsOf(inventory: InventoryRead) {
	return Option.match(AsyncResult.value(inventory), {onNone: Array.empty<InventoryRow>, onSome: Struct.get('rows')})
}

// Only an authoritative absence may drop the current selection. Hidden rows aren't valid detail targets.
export function absenceConfirmed(inventory: InventoryRead, id: ItemId) {
	if (!AsyncResult.isSuccess(inventory) || Array.some(rowsOf(inventory), row => row.item.id === id)) return false
	return pipe(
		ROW_SOURCES,
		Record.get(String.split(id, ':')[0]),
		Option.match({
			onNone: Function.constTrue,
			onSome: name => Array.some(inventory.value.sources, source => source.name === name && Option.isNone(source.error))
		})
	)
}

export const brands = [
	{pale: false, pattern: /\bt3 ?code\b/iu, source: brandMarks.t3},
	{pale: true, pattern: /\b(?:node|nodejs)(?:-MainThread)?\b/iu, source: artwork.nodejs},
	{pale: false, pattern: /\bbun(?:\.native)?\b/u, source: artwork.bun},
	{pale: false, pattern: /\b(?:postgres|postgresql|postmaster)\b/u, source: artwork.postgresql},
	{pale: false, pattern: /\bredis(?:-server)?\b/u, source: artwork.redis},
	{pale: false, pattern: /\b(?:docker|dockerd|containerd)\b/u, source: artwork.docker},
	{pale: false, pattern: /\b(?:vp|vite)\b/u, source: artwork.vite},
	{pale: true, pattern: /\bturbo\b/u, source: artwork.turborepoIconDark},
	{pale: false, pattern: /\besbuild\b/u, source: artwork.esbuild},
	{pale: false, pattern: /\bcloudflared\b/u, source: artwork.cloudflare}
]

// A workload's logo: our own app's icon, else the brand of the program it runs. A white `pale` mark needs a dark backing.
function markOf(name: string, programs: InventoryRow['programs']) {
	const app = Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.toLowerCase(Array.headNonEmpty(String.split(name, /[ -]/u))))
	)
	if (Predicate.isNotUndefined(app)) return {pale: false, pixel: true, source: app}
	// The program that holds the most memory comes first.
	const main = Option.match(Array.head(programs), {onNone: Function.constant(''), onSome: Struct.get('name')})
	const program = Option.getOrUndefined(Option.orElse(executableMark(name), () => executableMark(main)))
	if (Predicate.isNotUndefined(program)) return {pale: false, pixel: false, source: program}
	return pipe(
		brands,
		Array.findFirst(candidate => Option.isSome(String.match(`${name} ${main}`, candidate.pattern))),
		Option.map(entry => ({pale: entry.pale, pixel: false, source: entry.source})),
		Option.getOrUndefined
	)
}

// What stands for a workload that has no logo.
export function symbolOf(name: string) {
	if (Option.isSome(String.match(name, /minecraft/iu))) return 'cube'
	if (Option.isSome(String.match(name, /preview/iu))) return 'rectangle.on.rectangle'
	return 'terminal'
}

// A workload's mark on every surface: our own app's icon, such as Deploy's on deploy-update, else the brand of the program it runs, and the symbol drawn where it has neither, a clock for a job.
export function workloadCover(name: string, row: InventoryRow) {
	return {
		mark: markOf(name, row.programs),
		symbol: Option.contains(row.item.scheduled, true) ? 'clock' : symbolOf(name)
	} as const
}

import type {DateTime} from 'effect'
import {Match, Array, Function, Hash, HashMap, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, inZone} from '@deslop/components/format'
import type {ToolbarMenuItemOptions} from '@deslop/components/model'

import {DeployReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import {AppId, InventoryWatch, ItemId} from './contract.ts'
import type {InventoryItem, Process, Snapshot} from './contract.ts'
import {healthRank, itemOwner, workloadName, workloads} from './shared.ts'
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

const InventoryRead = AsyncResult.Schema({error: DeployReadFailure, success: InventoryWatch})

export type InventoryRead = typeof InventoryRead.Type

// This part of the screen's model, the messages that fill it, and the sheets that act on an app.
export const inventoryFields = {inventory: InventoryRead}

export const inventoryMessages = {
	Inventory: {result: InventoryRead},
	OpenedLogs: {id: AppId, name: Schema.String},
	Select: {id: ItemId}
}

// One line of a log, with an id it keeps while newer lines arrive, so a view adds the new ones and leaves the rest alone.
export type LogLine = typeof LogLine.Type
// oxlint-disable-next-line @deslop/lint/typed-id -- a line's id is derived from its own text, and only keys its view.
const LogLine = Schema.Struct({id: Schema.String, text: Schema.String})

export const inventoryDialogs = {
	// The lines last read, none until the first read lands, and why the stream stopped, if it has.
	Logs: {
		id: AppId,
		lines: Schema.Option(Schema.Array(LogLine)),
		name: Schema.String,
		problem: Schema.Option(Schema.String)
	}
}

// Problems first, then by name: a row keeps its place while its memory drifts.
const rowOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Order.String, (row: Row) => String.toLowerCase(workloadName(row.item)))),
	Order.combine(Order.mapInput(Order.String, (row: Row) => row.item.id))
)

// A log's text as its lines, each keyed by its own text and how many alike came before it.
export function logLines(text: string) {
	if (String.isEmpty(String.trim(text))) return Array.empty<LogLine>()
	return pipe(
		String.split(text, '\n'),
		Array.mapAccum(HashMap.empty<number, number>(), (seen, line) => {
			const hash = Hash.string(line)
			const nth = pipe(seen, HashMap.get(hash), Option.getOrElse(Function.constant(0)))
			return [HashMap.set(seen, hash, nth + 1), {id: `${hash}:${nth}`, text: line} satisfies LogLine]
		}),
		accumulated => accumulated[1]
	)
}

export function host(url: string) {
	return pipe(url, String.replace(/^https?:\/\//u, ''), String.split('/'))[0]
}

export function shown<A>(value: Option.Option<A>, format: (value: A) => string) {
	return Option.match(value, {onNone: Function.constant('—'), onSome: format})
}

// Why an app needs a look: the failure systemd recorded, else what its detail says.
export function reasonOf(item: InventoryItem) {
	return Option.match(item.failure, {onNone: () => item.detail, onSome: stop => stop.reason})
}

export function statusLine(row: Row, now: DateTime.Utc, restart: Option.Option<string>) {
	if (row.item.health !== 'quiet') {
		return pipe(
			row.item.failure,
			Option.flatMap(stop => stop.at),
			Option.match({onNone: () => reasonOf(row.item), onSome: at => `${reasonOf(row.item)} · ${ageOf(at, now)}`}),
			Option.some
		)
	}
	return restart
}

export const SECTIONS = ['Services', 'Apps', 'Previews', 'Containers', 'Jobs'] as const

// A row of the list: its section, when a job runs next, why it needs a look when it does, and what a swipe on it offers.
export function listItem(row: Row, now: DateTime.Utc, swipe: readonly ToolbarMenuItemOptions[]) {
	const job = Option.contains(row.item.scheduled, true)
	return {
		id: row.item.id,
		item: row.item,
		job,
		next: shown(row.item.next, at => inZone(at, 'minute')),
		reason: Option.getOrUndefined(statusLine(row, now, Option.none())),
		section: pipe(
			Match.value(row.item),
			Match.when(() => job, Function.constant('Jobs')),
			Match.when({kind: 'container'}, Function.constant('Containers')),
			Match.when({name: String.startsWith('preview-')}, Function.constant('Previews')),
			Match.when({name: String.startsWith('deslop-')}, Function.constant('Apps')),
			Match.orElse(Function.constant('Services'))
		),
		swipe,
		title: workloadName(row.item)
	}
}

export function ownerOf(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true)) return Option.none()
	return Option.some(itemOwner(item))
}

const snapshotRows = new WeakMap<Snapshot, readonly Row[]>()

export function rowsOf(inventory: InventoryRead) {
	return pipe(
		AsyncResult.value(inventory),
		Option.map(snapshot => {
			const stored = snapshotRows.get(snapshot)
			if (stored !== undefined) return stored
			const rows = Array.sort(workloads(snapshot.items), rowOrder)
			snapshotRows.set(snapshot, rows)
			return rows
		}),
		Option.getOrElse(Array.empty<Row>)
	)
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

// A service's logs as a view draws them: still reading, never read, read empty, or the lines, with why they stopped arriving when they have.
export function logsSheet(dialog: {readonly _tag: 'Logs'} & Schema.Struct.Type<typeof inventoryDialogs.Logs>) {
	const label = `${dialog.name} logs`
	return Option.match(dialog.lines, {
		onNone: () =>
			Option.match(dialog.problem, {
				onNone: () => ({...dialog, label, state: 'loading' as const, text: 'Loading logs…'}),
				onSome: text => ({...dialog, label, state: 'failed' as const, text})
			}),
		onSome: lines => {
			if (Array.isReadonlyArrayEmpty(lines) && Option.isNone(dialog.problem)) {
				return {...dialog, label, state: 'empty' as const, text: 'No logs'}
			}
			return {
				...dialog,
				label,
				rows: lines,
				state: 'ready' as const,
				text: pipe(
					lines,
					Array.map(line => line.text),
					Array.join('\n')
				)
			}
		}
	})
}

const appMarks: Readonly<Record<string, string>> = {
	auth: artwork.auth,
	deploy: artwork.deploy,
	gateway: artwork.gateway,
	opm: artwork.opm,
	portfolio: artwork.portfolio,
	scope: artwork.scope,
	stash: artwork.stash,
	trips: artwork.trips
}

const brands = [
	{pale: true, pattern: /\bt3code\b/u, source: artwork.t3Light},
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
export function markOf(name: string, item: Option.Option<InventoryItem>) {
	const app = appMarks[Array.headNonEmpty(String.split(name, /[ -]/u))]
	if (app !== undefined) return {pale: false, pixel: true, source: app}
	const process = pipe(
		item,
		Option.flatMap(found => found.processes),
		Option.getOrElse(Array.empty<Process>),
		Array.match({
			onEmpty: Function.constant(''),
			onNonEmpty: entries =>
				Array.max(
					entries,
					Order.mapInput(Number.Order, (entry: Process) => entry.memory)
				).name
		})
	)
	return pipe(
		brands,
		Array.findFirst(candidate => Option.isSome(String.match(`${name} ${process}`, candidate.pattern))),
		Option.map(entry => ({pale: entry.pale, pixel: false, source: entry.source})),
		Option.getOrUndefined
	)
}

// What stands for a workload that has no logo.
export function symbolOf(name: string) {
	if (Option.isSome(String.match(name, /minecraft/iu))) return 'cube.fill'
	if (Option.isSome(String.match(name, /preview/iu))) return 'rectangle.on.rectangle'
	return 'terminal'
}

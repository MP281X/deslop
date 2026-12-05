import {
	Match,
	Array,
	Boolean,
	DateTime,
	Function,
	Number,
	Option,
	Order,
	Record,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {Absent, ToolbarAction} from '@deslop/components/model'
import {ageOf, clockOf} from '@deslop/runtime/shared/format'

import {DeployReadFailure, Operation} from '#reads'

import {artwork} from './artwork.gen.ts'
import {AppId, ItemId, Snapshot} from './contract.ts'
import type {InventoryItem, Process} from './contract.ts'
import {healthRank, itemOwner, requestOf, rowUsageOrder, workloadName, workloads} from './shared.ts'
import type {Row} from './shared.ts'

import type {MachineHistory, Sample} from '#metrics/contract.ts'
import {appFigures, appReadings, cpuPercentOf, memoryOf} from '#metrics/screen.ts'

const ROW_SOURCES: Readonly<Record<string, string>> = {
	docker: 'Docker',
	exposure: 'Exposures',
	peer: 'Tailnet',
	port: 'Listening ports',
	system: 'System services',
	tailscale: 'Tailscale Serve',
	user: 'User services'
}

const InventoryRead = AsyncResult.Schema({error: DeployReadFailure, success: Snapshot})

export type InventoryRead = typeof InventoryRead.Type

// This part of the screen's model, the messages that fill it, and the sheets that act on an app.
export const inventoryFields = {inventory: InventoryRead}

export const inventoryMessages = {
	ConfirmedStop: {},
	Inventory: {result: InventoryRead},
	OpenedLogs: {id: AppId, name: Schema.String},
	OpenedStop: {id: AppId, name: Schema.String},
	Select: {id: ItemId}
}

export const inventoryDialogs = {
	Failure: {text: Schema.String},
	Logs: {id: AppId, name: Schema.String, result: Schema.Option(Schema.Result(Schema.String, Schema.String))},
	Stop: {id: AppId, name: Schema.String}
}

// Problems first, then the apps by memory, then the jobs a timer starts.
const rowOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(rowUsageOrder),
	Order.combine(Order.mapInput(Option.makeOrder(DateTime.Order), (row: Row) => row.item.next))
)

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

export function statusLine(row: Row, now: DateTime.Utc, restart?: string) {
	if (row.item.health !== 'quiet') {
		return pipe(
			row.item.failure,
			Option.flatMap(stop => stop.at),
			Option.match({onNone: () => reasonOf(row.item), onSome: at => `${reasonOf(row.item)} · ${ageOf(at, now)}`})
		)
	}
	if (restart !== undefined) return restart
	return undefined
}

export function addressOf(row: Row) {
	const url = pipe(
		[row.item, ...row.exposures],
		Array.findFirst(item => Option.isSome(item.url)),
		Option.flatMap(item => item.url)
	)
	const port = pipe(
		[row.item, ...row.listeners],
		Array.findFirst(item => Option.isSome(item.port)),
		Option.flatMap(item => item.port)
	)
	return Option.getOrUndefined(
		pipe(
			url,
			Option.map(host),
			Option.orElse(() => Option.map(port, value => `:${value}`))
		)
	)
}

export const SECTIONS = ['Services', 'Apps', 'Previews', 'Containers', 'Jobs'] as const

// The list section a row belongs to: its job, container, preview or app, else a service.
export function listItem(row: Row, now: DateTime.Utc, restart?: string, history?: MachineHistory, latest?: Sample) {
	const job = Option.contains(row.item.scheduled, true)
	const charted = !job && (row.item.kind === 'service' || row.item.kind === 'container')
	const figures = appFigures(row.item, latest)
	const reason = statusLine(row, now, restart)
	const status = Boolean.match(row.item.health === 'warning' && restart === undefined, {
		onFalse: Function.constant('error' as const),
		onTrue: Function.constant('warning' as const)
	})
	const address = addressOf(row) ?? ''
	const line = Boolean.match(row.item.kind === 'container', {
		onFalse: Function.constant(address),
		onTrue: () => pipe([address, 'Container'], Array.filter(String.isNonEmpty), Array.join(' · '))
	})
	return {
		id: row.item.id,
		item: row.item,
		job,
		line: Boolean.match(job, {
			onFalse: Function.constant(line),
			onTrue: () => {
				if (row.item.running) return 'Job · running'
				return 'Job · next run'
			}
		}),
		...(reason !== undefined && {problem: {reason, status}}),
		readings: Boolean.match(charted, {onFalse: () => [], onTrue: () => appReadings(row.item, history)}),
		section: pipe(
			Match.value(row.item),
			Match.when(() => job, Function.constant('Jobs')),
			Match.when({kind: 'container'}, Function.constant('Containers')),
			Match.when({name: String.startsWith('preview-')}, Function.constant('Previews')),
			Match.when({name: String.startsWith('deslop-')}, Function.constant('Apps')),
			Match.orElse(Function.constant('Services'))
		),
		title: workloadName(row.item),
		trailing: Boolean.match(job, {
			onFalse: () => `${shown(figures.memory, memoryOf)}\n${shown(figures.cpu, cpuPercentOf)}`,
			onTrue: () => shown(row.item.next, at => clockOf(at))
		})
	}
}

export function runJob(item: InventoryItem) {
	return Operation.cases.Run.make({request: requestOf(item)})
}

export function ownerOf(item?: InventoryItem) {
	if (item?.kind !== 'service' || !Option.contains(item.owned, true)) return Option.none()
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

export function failureSheet(
	dialog: {readonly _tag: 'Failure'} & Schema.Struct.Type<typeof inventoryDialogs.Failure>,
	pending: boolean,
	toolbar: readonly ToolbarAction[]
) {
	return {...dialog, label: 'Couldn’t complete the action', pending, toolbar}
}

export function logsSheet(
	dialog: {readonly _tag: 'Logs'} & Schema.Struct.Type<typeof inventoryDialogs.Logs>,
	pending: boolean,
	toolbar: readonly ToolbarAction[]
) {
	// The reading, an empty one and a failed one each have their own state, so a view draws them apart from the log itself.
	const read = Option.match(dialog.result, {
		onNone: () => ({state: 'loading' as const, text: 'Loading logs…'}),
		onSome: result =>
			Result.match(result, {
				onFailure: text => ({state: 'failed' as const, text}),
				onSuccess: text =>
					Boolean.match(String.isNonEmpty(String.trim(text)), {
						onFalse: () => ({state: 'empty' as const, text: 'No logs'}),
						onTrue: () => ({state: 'ready' as const, text})
					})
			})
	})
	return {...dialog, label: `${dialog.name} logs`, pending, ...read, toolbar}
}

export function stopSheet(
	dialog: {readonly _tag: 'Stop'} & Schema.Struct.Type<typeof inventoryDialogs.Stop>,
	pending: boolean,
	toolbar: readonly ToolbarAction[]
) {
	return {...dialog, label: `Stop ${dialog.name}?`, pending, text: `${dialog.name} stops running.`, toolbar}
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
export function markOf(name: string, item?: InventoryItem) {
	const app = appMarks[Array.headNonEmpty(String.split(name, /[ -]/u))]
	if (app !== undefined) return {pale: false, pixel: true, source: app}
	const process = pipe(
		item?.processes ?? Option.none(),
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

// The inventory a search leaves: the rows and the machine whose names match.
export function filteredInventory<
	S extends {
		readonly list: readonly {readonly item: {readonly name: string}; readonly line: string; readonly title: string}[]
		readonly machine?: {readonly name: string} | Absent
	}
>(screen: S, filter: {matches: (text: string) => boolean; value: string}) {
	return {
		...screen,
		list: Array.filter<S['list'][number]>(screen.list, app =>
			filter.matches(`${app.item.name} ${app.title} ${app.line}`)
		),
		machine: Option.getOrUndefined(
			Option.filter(Option.fromUndefinedOr(screen.machine), machine => filter.matches(machine.name))
		),
		searching: String.isNonEmpty(String.trim(filter.value))
	}
}

import {
	DateTime,
	Duration,
	Equal,
	Match,
	Array,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, countFormat, inZone} from '@deslop/components/format'
import {appMarks, brandMarks} from '@deslop/components/marks'
import type {CommandControl} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'

import {DeployReadFailure, Operation} from '#reads'

import {artwork} from './artwork.gen.ts'
import {AppId, InventoryItem, InventoryWatch, ItemId, LogLine} from './contract.ts'
import type {Process} from './contract.ts'
import {healthRank, ownerOf, workloadName, workloads} from './shared.ts'
import type {Row} from './shared.ts'

const RESTART_TEXT: Readonly<Record<string, string>> = {
	'Restart completed': 'Restarted',
	'Restart requested': 'Requested',
	'Restarting…': 'Restarting'
}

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

// This part of the screen's model, the messages that fill it, and the sheets that act on an app.
export type Foldable = typeof Foldable.Type
export const Foldable = Schema.Literals(['Containers', 'Jobs'])

export const inventoryFields = {expanded: Schema.Record(Schema.String, Schema.Boolean), inventory: InventoryRead}

export const inventoryMessages = {
	Expanded: {group: Foldable, open: Schema.Boolean},
	Inventory: {result: InventoryRead},
	OpenedLogs: {id: AppId, name: Schema.String},
	Select: {id: ItemId}
}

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

export function host(url: string) {
	return pipe(url, String.replace(/^https?:\/\//u, ''), String.split('/'))[0]
}

export function shown<A>(value: Option.Option<A>, format: (value: A) => string) {
	return Option.match(value, {onNone: Function.constant('—'), onSome: format})
}

// Why an app needs a look: the failure systemd recorded, else what its detail says.
export function reasonOf(item: InventoryItem) {
	return Option.match(item.failure, {
		onNone: () => (String.isEmpty(item.detail) ? item.state : item.detail),
		onSome: stop => stop.reason
	})
}

export type Status = {readonly text: string; readonly tone: State}

export function accessLabel(site: InventoryItem) {
	return Option.contains(site.publicAccess, true) ? 'Public' : 'Tailnet'
}

function schedule(next: Option.Option<DateTime.Utc>) {
	return Option.match(next, {
		onNone: () => ({text: 'None scheduled', tone: 'inactive'}) as const,
		onSome: at => ({text: `Next ${inZone(at, 'minute')}`, tone: 'scheduled'}) as const
	})
}

export function itemStatus(item: InventoryItem): Status {
	if (item.health === 'error') return {text: 'Failed', tone: 'error'}
	if (item.health === 'warning') return {text: 'Warning', tone: 'warning'}
	if (item.kind === 'exposure') return {text: 'Online', tone: 'healthy'}
	if (item.kind === 'port') return {text: 'Listening', tone: 'healthy'}
	if (String.startsWith(item.state, 'activating')) return {text: 'Starting', tone: 'progress'}
	if (String.startsWith(item.state, 'deactivating')) return {text: 'Stopping', tone: 'progress'}
	if (item.running) return {text: 'Running', tone: 'healthy'}
	if (Option.contains(item.scheduled, true)) return schedule(item.next)
	return {text: 'Stopped', tone: 'inactive'}
}

export function problemOf(item: InventoryItem, now: DateTime.Utc) {
	if (item.health === 'quiet') return undefined
	return pipe(
		item.failure,
		Option.flatMap(Struct.get('at')),
		Option.match({onNone: () => reasonOf(item), onSome: at => `${reasonOf(item)} · ${ageOf(at, now)}`})
	)
}

export function groupSummary(title: Foldable, apps: readonly ReturnType<typeof listItem>[]) {
	const running = Array.countBy(apps, app => app.item.running)
	const next = pipe(
		apps,
		Array.flatMap(app => Option.toArray(app.item.next)),
		Array.match({
			onEmpty: () => Option.none<DateTime.Utc>(),
			onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
		})
	)
	const containers: Status =
		running === 0
			? {text: 'All stopped', tone: 'inactive'}
			: {text: `${countFormat.format(running)} running`, tone: 'healthy'}
	const status = title === 'Jobs' ? schedule(next) : containers
	const failed = Array.countBy(apps, app => app.item.health === 'error')
	const warnings = Array.countBy(apps, app => app.item.health === 'warning')
	const tone = failed > 0 ? ('error' as const) : ('warning' as const)
	const warningLabel = warnings === 1 ? 'warning' : 'warnings'
	const issue = failed > 0 ? `${countFormat.format(failed)} failed` : `${countFormat.format(warnings)} ${warningLabel}`
	const attention = failed + warnings > 0
	return {
		attention,
		count: countFormat.format(apps.length),
		status: attention ? {text: `${issue} · ${status.text}`, tone} : status,
		symbol: title === 'Jobs' ? ('arrow.clockwise' as const) : ('cube' as const)
	}
}

export const SECTIONS = ['Services', 'Apps', 'Previews', 'Containers', 'Jobs'] as const

export class Badge extends Schema.Class<Badge, {readonly brand: unique symbol}>('deploy/Badge')({
	label: Schema.String,
	symbol: Schema.Literals(['arrow.clockwise', 'exclamationmark.triangle', 'xmark.octagon']),
	text: Schema.String,
	tone: InventoryItem.members[0].fields.health
}) {}

// What is known of a service's restarts: a Restart in flight or just landed, and the starts its journal recorded, read only for the service whose history is open.
export type RestartStatus = {readonly request: Option.Option<string>; readonly restarts: readonly DateTime.Utc[]}

// A Restart he sent comes first, then the hour's recorded starts, then why the row needs a look.
export function badgeOf(item: InventoryItem, now: DateTime.Utc, restart: RestartStatus) {
	const reason = item.health === 'quiet' ? undefined : reasonOf(item)
	const request = Option.getOrUndefined(restart.request)
	if (Predicate.isNotUndefined(request)) {
		return Option.some(
			Badge.make({label: request, symbol: 'arrow.clockwise', text: RESTART_TEXT[request] ?? request, tone: item.health})
		)
	}
	const recent = Array.filter(restart.restarts, at => Duration.toHours(DateTime.distance(at, now)) <= 1)
	const last = Option.getOrUndefined(Array.last(recent))
	if (Predicate.isNotUndefined(last)) {
		const time = inZone(last, 'minute')
		return Option.some(
			Badge.make({
				label: Array.join(
					[
						`${recent.length === 1 ? '1 restart' : `${recent.length} restarts`} in 1 h, last ${time}`,
						...(Predicate.isUndefined(reason) ? [] : [reason])
					],
					' · '
				),
				symbol: 'arrow.clockwise',
				text: `${recent.length} · ${time}`,
				tone: item.health === 'quiet' && recent.length > 1 ? 'warning' : item.health
			})
		)
	}
	if (Predicate.isUndefined(reason)) return Option.none<Badge>()
	if (item.health === 'error') {
		const at = Option.flatMap(item.failure, Struct.get('at'))
		return Option.some(
			Badge.make({
				label: Option.match(at, {
					onNone: () => `Failed · ${reason}`,
					onSome: found => `Failed · ${reason} · ${ageOf(found, now)}`
				}),
				symbol: 'xmark.octagon',
				text: Option.match(at, {onNone: Function.constant('Failed'), onSome: found => inZone(found, 'minute')}),
				tone: item.health
			})
		)
	}
	return Option.some(Badge.make({label: reason, symbol: 'exclamationmark.triangle', text: reason, tone: item.health}))
}

// A row of the list: its section, when a job runs next, what its badge says, and what a swipe on it offers.
export function listItem(
	row: Pick<Row, 'item'>,
	now: DateTime.Utc,
	swipe: readonly CommandControl[],
	restart: RestartStatus
) {
	const job = Option.contains(row.item.scheduled, true)
	return {
		badge: badgeOf(row.item, now, restart),
		id: row.item.id,
		item: row.item,
		job,
		next: schedule(row.item.next),
		reason: problemOf(row.item, now),
		section: pipe(
			Match.value(row.item),
			Match.when(() => job, Function.constant('Jobs')),
			Match.when({kind: 'container'}, Function.constant('Containers')),
			Match.when({name: String.startsWith('preview-')}, Function.constant('Previews')),
			Match.when({name: String.startsWith('deslop-')}, Function.constant('Apps')),
			Match.orElse(Function.constant('Services'))
		),
		status: itemStatus(row.item),
		swipe,
		title: workloadName(row.item)
	}
}

const snapshotRows = new WeakMap<InventoryWatch, readonly Row[]>()

export function rowsOf(inventory: InventoryRead) {
	return pipe(
		AsyncResult.value(inventory),
		Option.map(snapshot => {
			const stored = snapshotRows.get(snapshot)
			if (Predicate.isNotUndefined(stored)) return stored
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
			return {...dialog, label, rows: lines, state: 'ready' as const, text: ''}
		}
	})
}

const brands = [
	{pale: false, pattern: /\bt3code\b/u, source: brandMarks.t3},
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
	const app = Option.getOrUndefined(
		Record.get<string, string>(appMarks, Array.headNonEmpty(String.split(name, /[ -]/u)))
	)
	if (Predicate.isNotUndefined(app)) return {pale: false, pixel: true, source: app}
	const process = pipe(
		item,
		Option.flatMap(Struct.get('processes')),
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
	if (Option.isSome(String.match(name, /minecraft/iu))) return 'cube'
	if (Option.isSome(String.match(name, /preview/iu))) return 'rectangle.on.rectangle'
	return 'terminal'
}

// What is known of a service's restarts: one he sent, still running or just landed, and the starts recorded in the hour of the service whose history is open.
export function restartStatus(
	model: {
		readonly admin: boolean
		readonly appHistory: AsyncResult.AsyncResult<{readonly restarts: readonly DateTime.Utc[]}, unknown>
		readonly effectiveApp: Option.Option<AppId>
		readonly executing: Option.Option<Operation>
		readonly requested: readonly {readonly id: ItemId; readonly text: string}[]
	},
	item: InventoryItem
) {
	const owner = ownerOf(item)
	return {
		request: Option.exists(
			model.executing,
			operation => Operation.isAnyOf(['Restart'])(operation) && Option.contains(owner, operation.id)
		)
			? Option.some('Restarting…')
			: pipe(
					model.requested,
					Array.findFirst(ack => model.admin && ack.id === item.id),
					Option.map(Struct.get('text'))
				),
		restarts: pipe(
			AsyncResult.value(model.appHistory),
			Option.filter(() => Option.isSome(owner) && Equal.equals(model.effectiveApp, owner)),
			Option.match({onNone: Array.empty<DateTime.Utc>, onSome: hour => hour.restarts})
		)
	} satisfies RestartStatus
}

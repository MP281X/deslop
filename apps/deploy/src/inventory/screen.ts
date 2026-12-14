import {
	DateTime,
	Duration,
	Equal,
	Match,
	Array,
	Function,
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

import {ageOf, inZone} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {CommandControl} from '@deslop/components/model'

import {DeployReadFailure, Operation} from '#reads'

import {AppId, InventoryItem, InventoryWatch, ItemId, LogLine} from './contract.ts'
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
export const inventoryFields = {inventory: InventoryRead}

export const inventoryMessages = {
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
	return Option.match(item.failure, {onNone: () => item.detail, onSome: stop => stop.reason})
}

export function statusLine(row: Pick<Row, 'item'>, now: DateTime.Utc, restart: Option.Option<string>) {
	if (row.item.health !== 'quiet') {
		return pipe(
			row.item.failure,
			Option.flatMap(Struct.get('at')),
			Option.match({onNone: () => reasonOf(row.item), onSome: at => `${reasonOf(row.item)} · ${ageOf(at, now)}`}),
			Option.some
		)
	}
	return restart
}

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

// A workload's mark: our own app's pixel icon, a letter for T3 Code, else a symbol for what it is.
export type Mark = typeof Mark.Type
export const Mark = Schema.TaggedUnion({
	Icon: {source: Schema.String},
	Letter: {letter: Schema.String},
	Symbol: {symbol: Schema.Literals(['cube', 'server.rack', 'terminal'])}
})

export function markOf(item: InventoryItem) {
	const name = workloadName(item)
	const app = Option.getOrUndefined(
		Record.get<string, string>(appMarks, Array.headNonEmpty(String.split(name, /[ -]/u)))
	)
	if (Predicate.isNotUndefined(app)) return Mark.cases.Icon.make({source: app})
	if (Option.isSome(String.match(name, /^t3code\b/u))) return Mark.cases.Letter.make({letter: 'T'})
	if (item.kind === 'container' || Option.isSome(String.match(name, /minecraft/iu))) {
		return Mark.cases.Symbol.make({symbol: 'cube'})
	}
	return Mark.cases.Symbol.make({symbol: 'terminal'})
}

export const MACHINE_MARK = Mark.cases.Symbol.make({symbol: 'server.rack'})

// The job that runs soonest, which its folded group names.
export function soonestJob(rows: readonly {readonly item: InventoryItem}[]) {
	return pipe(
		rows,
		Array.flatMap(row =>
			Option.contains(row.item.scheduled, true)
				? Option.toArray(Option.map(row.item.next, at => ({at, name: workloadName(row.item)})))
				: []
		),
		Array.match({
			onEmpty: Option.none,
			onNonEmpty: jobs => Option.some(Array.min(jobs, Order.mapInput(DateTime.Order, Struct.get('at'))))
		})
	)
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
		mark: markOf(row.item),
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
		// Stopped is news for a service or container, not for a job between runs.
		stopped: !job && (row.item.kind === 'service' || row.item.kind === 'container') && !row.item.running,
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

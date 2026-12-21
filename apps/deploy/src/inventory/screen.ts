import {
	DateTime,
	Duration,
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

import {APP_TITLES} from '@deslop/components/apps'
import {STATUS, ageOf, countOf, inZone, windowOf} from '@deslop/components/format'
import {appMarks, brandMarks, executableMark} from '@deslop/components/marks'
import type {State} from '@deslop/components/tokens'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import type {ItemId, ProcessTrack} from './contract.ts'
import {InventoryItem, InventoryWatch} from './contract.ts'
import {rowOrder, workloadName, workloads} from './shared.ts'
import type {Row} from './shared.ts'

import {processSymbol} from '#processes/shared.ts'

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

export function problemOf(item: InventoryItem, now: DateTime.Utc) {
	if (item.health === 'quiet') return undefined
	return pipe(
		item.failure,
		Option.flatMap(Struct.get('at')),
		Option.match({onNone: () => reasonOf(item), onSome: at => `${reasonOf(item)} · ${ageOf(at, now)}`})
	)
}

export const JOB_SYMBOL = 'clock' as const

export function restartWindow(range: TimeFrame) {
	return range === '10m' || range === '1h' ? range : 'latest 1h only'
}
export function restartsCount(restarts: readonly DateTime.Utc[], now: DateTime.Utc) {
	return Array.countBy(restarts, at => Duration.toHours(DateTime.distance(at, now)) <= 1)
}

export class Badge extends Schema.Class<Badge, {readonly brand: unique symbol}>('deploy/Badge')({
	label: Schema.String,
	symbol: Schema.Literals(['arrow.clockwise', 'exclamationmark.triangle', 'xmark.octagon']),
	text: Schema.String,
	tone: InventoryItem.members[0].fields.health
}) {}

// The hour's recorded starts come first, then why the row needs a look. The list reads them together and the detail reads the selected app.
export function badgeOf(
	item: InventoryItem,
	now: DateTime.Utc,
	restarts: readonly DateTime.Utc[],
	range: TimeFrame = '1h'
) {
	const reason = item.health === 'quiet' ? undefined : reasonOf(item)
	const recent = Array.filter(restarts, at => Duration.toHours(DateTime.distance(at, now)) <= 1)
	const last = Option.getOrUndefined(Array.last(recent))
	if (Predicate.isNotUndefined(last)) {
		const time = inZone(last, 'minute')
		return Option.some(
			Badge.make({
				label: Array.join(
					[
						`${countOf(recent.length, 'restart', 'restarts')} in ${restartWindow(range)}, last ${time}`,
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
					onNone: () => `${itemStatus(item).text} · ${reason}`,
					onSome: found => `${itemStatus(item).text} · ${reason} · ${ageOf(found, now)}`
				}),
				symbol: 'xmark.octagon',
				text: Option.match(at, {onNone: () => itemStatus(item).text, onSome: found => inZone(found, 'minute')}),
				tone: item.health
			})
		)
	}
	return Option.some(Badge.make({label: reason, symbol: 'exclamationmark.triangle', text: reason, tone: item.health}))
}

export function workloadTitle(item: InventoryItem) {
	const name = workloadName(item)
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, name)) ?? name
}

export function workloadPage(item: InventoryItem) {
	if (Option.contains(item.scheduled, true)) return 'jobs' as const
	if (item.kind === 'service' && String.startsWith(item.name, 'preview-')) return 'previews' as const
	return 'apps' as const
}

// How long a running workload has run since its current start, as its row says it: "up 3 d"; none while it isn't running or the start wasn't read.
export function uptimeOf(item: InventoryItem, now: DateTime.Utc) {
	return pipe(
		item.started,
		Option.filter(() => item.running),
		Option.map(started => `up ${windowOf(DateTime.distance(started, now))}`)
	)
}

export function listItem(
	row: Omit<Row, 'listeners'>,
	now: DateTime.Utc,
	starts: readonly DateTime.Utc[],
	range: TimeFrame = '1h'
) {
	const restarts =
		range === '10m'
			? Array.filter(starts, at =>
					DateTime.isGreaterThanOrEqualTo(at, DateTime.subtractDuration(now, Duration.minutes(10)))
				)
			: starts
	const page = workloadPage(row.item)
	const job = page === 'jobs'
	const status = itemStatus(row.item)
	const next = schedule(row.item.next)
	return {
		badge: badgeOf(row.item, now, restarts, range),
		id: row.item.id,
		item: row.item,
		job,
		next,
		page,
		previewUrl:
			page === 'previews'
				? pipe(
						[row.item, ...row.exposures],
						Array.map(Struct.get('url')),
						Array.getSomes,
						Array.findFirst(url => URL.canParse(url) && Option.isSome(String.match(url, /^https?:\/\//iu))),
						Option.getOrUndefined
					)
				: undefined,
		reason: problemOf(row.item, now),
		restarts: restartsCount(restarts, now),
		sites: Array.getSomes(
			Array.map(row.exposures, site =>
				Option.map(site.url, url => ({access: accessLabel(site), id: site.id, label: host(url), url}))
			)
		),
		status,
		title: workloadTitle(row.item),
		// A job in trouble says so: its next run never stands in for the failure.
		trailing:
			job && row.item.health === 'quiet' && !row.item.running && Option.isSome(row.item.next) ? next.text : status.text,
		uptime: uptimeOf(row.item, now)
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
export function markOf(name: string, item: Option.Option<InventoryItem>) {
	const app = Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.toLowerCase(Array.headNonEmpty(String.split(name, /[ -]/u))))
	)
	if (Predicate.isNotUndefined(app)) return {pale: false, pixel: true, source: app}
	const process = pipe(
		item,
		Option.flatMap(Struct.get('processes')),
		Option.getOrElse(Array.empty<ProcessTrack>),
		Array.match({
			onEmpty: Function.constant(''),
			onNonEmpty: entries =>
				Array.max(
					entries,
					Order.mapInput(Number.Order, (entry: ProcessTrack) => entry.memory)
				).label.name
		})
	)
	const program = Option.getOrUndefined(Option.orElse(executableMark(name), () => executableMark(process)))
	if (Predicate.isNotUndefined(program)) return {pale: false, pixel: false, source: program}
	return pipe(
		brands,
		Array.findFirst(candidate => Option.isSome(String.match(`${name} ${process}`, candidate.pattern))),
		Option.map(entry => ({pale: entry.pale, pixel: false, source: entry.source})),
		Option.getOrUndefined
	)
}

function executableArtwork(name: string) {
	return pipe(
		brands,
		Array.findFirst(candidate => Option.isSome(String.match(name, candidate.pattern))),
		Option.map(entry => ({pale: entry.pale, source: entry.source}))
	)
}

export function processMark(name: string, title = '') {
	const found = Option.orElse(executableArtwork(name), () =>
		String.isNonEmpty(title) ? executableArtwork(title) : Option.none()
	)
	return {
		pale: Option.exists(found, Struct.get('pale')),
		source: pipe(
			executableMark(name),
			Option.orElse(() => executableMark(title)),
			Option.orElse(() => Option.map(found, Struct.get('source')))
		),
		symbol: processSymbol(name)
	}
}

// What VoiceOver says for a row whose mark stands for its name: the name, then any state, start or reason the mark only hints at.
export function rowLabel(app: ReturnType<typeof listItem>) {
	const said = Option.match(app.badge, {
		onNone: () => [
			...(app.status.tone === 'healthy' ? [] : [app.status.text]),
			...(Predicate.isUndefined(app.reason) ? [] : [app.reason])
		],
		onSome: badge => [badge.label]
	})
	return Array.join([app.title, ...said], ', ')
}

// What stands for a workload that has no logo.
export function symbolOf(name: string) {
	if (Option.isSome(String.match(name, /minecraft/iu))) return 'cube'
	if (Option.isSome(String.match(name, /preview/iu))) return 'rectangle.on.rectangle'
	return 'terminal'
}

// A workload's mark on every surface: our own app's icon, such as Deploy's on deploy-update, else the brand of the program it runs, and the symbol drawn where it has neither, a clock for a job.
export function workloadCover(name: string, item: InventoryItem) {
	return {
		mark: markOf(name, Option.some(item)),
		symbol: Option.contains(item.scheduled, true) ? JOB_SYMBOL : symbolOf(name)
	} as const
}

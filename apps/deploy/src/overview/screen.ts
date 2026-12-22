import {Array, DateTime, Duration, HashSet, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf, dayOf, inZone, isSameDay, listOf, nounOf, timesOf} from '@deslop/components/format'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {scopePath} from '@deslop/runtime/shared/activity'

import {scopeApp} from '#reads'

import type {Alarm, Metric} from '#home/screen.ts'
import {lookRank, timeline} from '#home/screen.ts'
import {MACHINE} from '#inventory/contract.ts'
import type {FailureCount, ItemId} from '#inventory/contract.ts'
import {accessLabel, host, listItem, reasonOf, workloadCover, rowsOf} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN, itemOwner} from '#inventory/shared.ts'
import {loadChart, sparkOf} from '#load/screen.ts'
import type {LoadChart, HistoryState} from '#load/screen.ts'
import type {Board, machineDetail} from '#machine/screen.ts'
import type {AppStop} from '#metrics/contract.ts'
import type {StartsRead} from '#metrics/screen.ts'
import {endsOf, startsOf} from '#metrics/screen.ts'

const KINDS = {
	exposures: {place: 2, plural: 'addresses', singular: 'address'},
	jobs: {place: 1, plural: 'jobs', singular: 'job'},
	services: {place: 0, plural: 'services', singular: 'service'}
} as const satisfies Record<Group, {readonly place: number; readonly plural: string; readonly singular: string}>

export type Group = typeof Group.Type
// In the order the list shows them.
export const Group = Schema.Literals(['services', 'jobs', 'exposures'])

// A stretch of time as a sentence says it, in its largest whole unit: "3 hours".
export function lengthOf(span: Duration.Duration) {
	const parts = Duration.parts(span)
	if (parts.days > 0) return countOf(parts.days, 'day', 'days')
	if (parts.hours > 0) return countOf(parts.hours, 'hour', 'hours')
	return countOf(Number.max(1, parts.minutes), 'minute', 'minutes')
}

// Whether a row needs the person: it failed, warns or restarted more than once within the hour.
export function needsYou(app: ReturnType<typeof listItem>) {
	return lookRank(app) < 2
}

// What needs the person most comes first: a service that keeps restarting, the most often first, then one that failed, then a job, which waits for its next run anyway.
const needOrder = Order.combineAll<ReturnType<typeof listItem>>([
	Order.mapInput(Order.Boolean, app => !needsYou(app)),
	Order.mapInput(Order.Boolean, app => needsYou(app) && app.job),
	Order.mapInput(Order.flip(Order.Number), app => (app.restarts > 1 ? app.restarts : 0)),
	Order.mapInput(Order.Number, lookRank)
])

export function troubleTone(app: ReturnType<typeof listItem>): Alarm {
	return app.status.tone === 'warning' ? 'warning' : 'error'
}

// Why a row needs the person, as one sentence: how often it restarted this hour, or since when it failed and what stopped it.
export function troubleOf(app: ReturnType<typeof listItem>, now: DateTime.Utc) {
	if (app.restarts > 1) return `Restarted ${timesOf(app.restarts)} this hour`
	// A container Docker calls unhealthy still runs: it stopped answering the check it brought along.
	const reason = app.item.state === 'unhealthy' ? 'Not answering' : reasonOf(app.item)
	return pipe(
		app.item.failure,
		Option.flatMap(Struct.get('at')),
		Option.map(at => `${lengthOf(DateTime.distance(at, now))} ago`),
		Option.match({
			onNone: () => reason,
			// A reason that already says it failed is not said twice.
			onSome: ago =>
				String.startsWith(reason, 'Failed') ? `${reason}, ${ago}` : `Failed ${ago}, ${String.uncapitalize(reason)}`
		})
	)
}

// A job's next run: the time alone today, its day with it after that.
export function nextRun(at: DateTime.Utc, now: DateTime.Utc) {
	const time = inZone(at, 'minute')
	return isSameDay(now, at) ? time : `${dayOf(at, now)}, ${time}`
}

// What stands under a calm app's name: how long it has run, or when a job runs next.
function calmLine(app: ReturnType<typeof listItem>, now: DateTime.Utc) {
	if (app.item.kind === 'exposure') return Option.some(accessLabel(app.item))
	if (app.status.tone === 'progress') return Option.some(app.status.text)
	if (app.item.running) return Option.map(app.item.started, at => `Up ${lengthOf(DateTime.distance(at, now))}`)
	return pipe(
		app.item.next,
		Option.map(at => `Next run ${nextRun(at, now)}`),
		Option.orElse(() => Option.some(app.status.text))
	)
}

export type Look = {
	readonly board: Board
	readonly failures: Option.Option<readonly FailureCount[]>
	readonly now: DateTime.Utc
	readonly scopeOrigin: Option.Option<string>
	readonly starts: StartsRead
}

// Every row in the one order the sidebar and the list share: what needs the person, then the services, the jobs and the addresses, each by name.
export function appsOf(inventory: InventoryRead, look: Look) {
	return pipe(
		rowsOf(inventory),
		Array.map(row => {
			const app = listItem(row, look.now, startsOf(look.starts, row.item))
			const needs = needsYou(app)
			const calmGroup = app.job ? ('jobs' as const) : ('services' as const)
			return {
				app,
				cover: workloadCover(app.title, row),
				group: app.item.kind === 'exposure' ? ('exposures' as const) : calmGroup,
				id: app.id,
				line: needs ? Option.some(troubleOf(app, look.now)) : calmLine(app, look.now),
				needs,
				next: Option.map(app.item.next, at => nextRun(at, look.now)),
				row,
				// A port of no service is there only while it listens.
				running: app.item.running || app.item.kind === 'port',
				// Its page in Scope over the span, with how many of its requests failed when any did; none for what Scope doesn't know.
				scope: Option.map(Option.all({app: scopeApp(app.item), origin: look.scopeOrigin}), found => {
					const failures = pipe(
						look.failures,
						Option.flatMap(Array.findFirst(count => count.app === found.app)),
						Option.filter(count => count.count > 0),
						Option.map(Struct.get('count'))
					)
					const path = scopePath(found.app, {range: look.board.range})
					return {failures, path, url: new URL(path, found.origin).href}
				}),
				spark: sparkOf(timeline(look.board, Option.some(itemOwner(app.item))).cpu),
				title: app.title,
				tone: troubleTone(app)
			}
		}),
		Array.sortBy(
			Order.mapInput(needOrder, entry => entry.app),
			Order.mapInput(Order.Number, entry => (entry.needs ? 0 : KINDS[entry.group].place))
		)
	)
}
export type AppEntry = ReturnType<typeof appsOf>[number]

// What a launch opens on: the first app that needs the person, else the machine. None until the inventory and the hour's restarts are read, and none from a saved list while the live one is about to land.
export function opensOn(inventory: InventoryRead, starts: StartsRead, now: DateTime.Utc) {
	if (Option.isNone(AsyncResult.value(inventory))) return Option.none<ItemId>()
	if (isSavedRead(inventory) ? inventory.waiting : AsyncResult.isInitial(starts)) return Option.none<ItemId>()
	return pipe(
		rowsOf(inventory),
		Array.map(row => listItem(row, now, startsOf(starts, row.item))),
		Array.filter(needsYou),
		Array.match({onEmpty: () => Option.some(MACHINE), onNonEmpty: apps => Option.some(Array.min(apps, needOrder).id)})
	)
}

// The machine's own line: how many of each kind need the person.
export function machineLine(apps: readonly AppEntry[]) {
	const groups = Array.groupBy(apps, Struct.get('group'))
	const parts = Array.flatMap(Group.literals, group => {
		const all = groups[group] ?? []
		const count = Array.countBy(all, Struct.get('needs'))
		if (count === 0) return []
		const words = countOf(all.length, KINDS[group].singular, KINDS[group].plural)
		// Where every one of them does, as in an answer about what fails, there is no whole to tell.
		return [{count, words: count === all.length ? words : `${count} of ${words}`}]
	})
	if (Array.isArrayEmpty(parts)) return Option.none<string>()
	const count = Number.sumAll(Array.map(parts, Struct.get('count')))
	return Option.some(`${listOf(Array.map(parts, Struct.get('words')))} ${nounOf(count, 'needs', 'need')} you`)
}

// The page of a launch until the live reads settle it: a saved list stands in while they are slow or out of reach, and what they find then takes its place only for an app that needs the person.
export function openedOn(
	held: {readonly opened: Option.Option<ItemId>; readonly settled: boolean},
	read: {readonly inventory: InventoryRead; readonly now: DateTime.Utc; readonly starts: StartsRead}
) {
	const found = held.settled ? Option.none<ItemId>() : opensOn(read.inventory, read.starts, read.now)
	return {
		opened: pipe(
			found,
			Option.filter(id => id !== MACHINE),
			Option.orElse(() => held.opened),
			Option.orElse(() => found)
		),
		// A failed read of the restarts settles nothing: its retry may still find the app that needs the person.
		settled:
			held.settled ||
			(Option.isSome(found) &&
				!isSavedRead(read.inventory) &&
				AsyncResult.isSuccess(read.starts) &&
				Option.isNone(read.starts.value.error))
	}
}

export type Context = Look & {readonly history: HistoryState; readonly machine: ReturnType<typeof machineDetail>}

// How an app's runs began again and ended in the hour, the newest end first.
export type Runs = {readonly restarts: readonly DateTime.Utc[]; readonly stops: readonly AppStop[]}

// What ended the runs of an app that keeps restarting: an update aside, and only an end it came back from.
function restartReason(entry: AppEntry, runs: Runs) {
	return pipe(
		runs.stops,
		Array.findFirst(
			stop =>
				stop.reason !== STOPPED_CLEAN && Array.some(runs.restarts, at => DateTime.isGreaterThanOrEqualTo(at, stop.at))
		),
		Option.filter(() => entry.app.restarts > 1),
		Option.map(Struct.get('reason'))
	)
}

// One app's page: why it needs the person or how long it has run, its share of the machine over the span with each restart, what it runs and where it is reached.
function appPage(entry: AppEntry, context: Context) {
	const id = itemOwner(entry.app.item)
	const charted = entry.app.item.kind === 'service' || entry.app.item.kind === 'container'
	const restarts = startsOf(context.starts, entry.app.item)
	const stops = endsOf(context.starts, entry.app.item)
	function load(metric: Metric, marks: typeof restarts) {
		return loadChart(context.board, {
			app: Option.some({id, metric}),
			machine: context.machine,
			metric,
			restarts: marks,
			state: context.history
		})
	}
	const cpu = load('cpu', restarts)
	const memory = load('memory', [])
	const exposed = pipe(entry.row.exposures, Array.map(Struct.get('port')), Array.getSomes, HashSet.fromIterable)
	return {
		// A service with nothing read says so once; a job that did not run within the span has no chart.
		charts: Array.filter([cpu, memory], chart => charted && (chart.read || (chart === cpu && !entry.app.job))),
		// A calm job says it under its name already.
		next: Option.filter(entry.next, () => entry.needs),
		// Its memory with each restart, where running out of it is why the app needs the person.
		outOfMemory: pipe(
			restartReason(entry, {restarts, stops}),
			Option.filter(reason => entry.needs && memory.read && reason === OUT_OF_MEMORY),
			Option.map(() => load('memory', restarts))
		),
		programs: entry.row.programs,
		// Its addresses with who can open them or why they fail, then its other ports with who reaches those.
		reach: {
			addresses: Array.flatMap(entry.row.exposures, site =>
				Option.toArray(
					Option.map(site.url, url => ({
						id: site.id,
						line: site.health === 'quiet' ? accessLabel(site) : reasonOf(site),
						title: host(url),
						tone: site.health === 'quiet' ? Option.none<Alarm>() : Option.some<Alarm>(site.health),
						url
					}))
				)
			),
			ports: pipe(
				entry.row.listeners,
				Array.filter(listener => !Option.contains(listener.address, 'container')),
				// Only a loopback address keeps to this machine; any other, such as `*`, takes connections from its networks too.
				Array.map(listener =>
					Option.map(listener.port, port => ({
						local: Option.exists(listener.address, address =>
							Option.isSome(String.match(address, /^(?:127\.|\[::1\]:)/u))
						),
						port
					}))
				),
				Array.getSomes,
				Array.groupBy(found => `${found.port}`),
				Record.values,
				Array.map(found => ({
					line: Array.every(found, Struct.get('local')) ? 'This machine only' : 'On the network',
					port: found[0].port
				})),
				Array.filter(found => !HashSet.has(exposed, found.port))
			)
		},
		restarts,
		scope: entry.scope,
		stops
	}
}

// The state a chart of an app that needs the person is drawn in: its CPU, which its restarts stand on, and its memory where that is what ended the runs.
export function chartTone(page: Option.Option.Value<Overview['app']>, chart: LoadChart) {
	return Option.liftPredicate(
		page.entry.tone,
		() => page.entry.needs && (chart.metric === 'cpu' || Option.isSome(page.outOfMemory))
	)
}

// Why an app needs the person in the words of an answer: how often it restarted, and what ended its runs.
export function troubleAnswer(entry: AppEntry, runs: Runs) {
	const reason = Option.map(restartReason(entry, runs), said =>
		said === OUT_OF_MEMORY ? 'out of memory' : String.uncapitalize(said)
	)
	return Option.map(entry.line, line => Array.join([String.uncapitalize(line), ...Option.toArray(reason)], ', '))
}

// Everything a surface draws of the machine: its items, and the page of the one on show.
export function overviewOf(inventory: InventoryRead, context: Context, shown: ItemId) {
	const apps = appsOf(inventory, context)
	const app = pipe(
		apps,
		Array.findFirst(entry => entry.id === shown),
		Option.map(entry => ({...appPage(entry, context), entry}))
	)
	return {
		app,
		apps,
		id: shown,
		line: machineLine(apps),
		// The machine's three measures over the span, while it is what is on show.
		machine: Option.match(app, {
			onNone: () =>
				Array.map(['cpu', 'memory', 'storage'] as const, metric =>
					loadChart(context.board, {
						app: Option.none(),
						machine: context.machine,
						metric,
						restarts: [],
						state: context.history
					})
				),
			onSome: Array.empty<LoadChart>
		}),
		spark: sparkOf(timeline(context.board, Option.none()).cpu),
		title: context.machine.name
	}
}
export type Overview = ReturnType<typeof overviewOf>

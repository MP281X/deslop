import {Array, DateTime, Equal, Function, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countFormat, countOf, inZone, noneOf, READING, windowOf} from '@deslop/components/format'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {scopeApp} from '#reads'

import type {InventoryItem} from '#inventory/contract.ts'
import {accessLabel, host, shown, reasonOf, itemStatus, problemOf, workloadTitle} from '#inventory/screen.ts'
import type {Row} from '#inventory/shared.ts'
import {historyApp, ownerOf} from '#inventory/shared.ts'
import type {Sample} from '#metrics/contract.ts'
import type {ProcessDaysRead, AppRead} from '#metrics/screen.ts'
import {appCpu} from '#metrics/screen.ts'
import {processRows, processRowsAt, processRowsBetween} from '#processes/screen.ts'

function endpointsOf(row: Row) {
	const ports = pipe(
		row.listeners,
		Array.filter(listener => Option.isSome(listener.port) && !Option.contains(listener.address, 'container')),
		Array.dedupeWith((first, second) => Equal.equals(first.port, second.port)),
		Array.map(listener => ({
			id: listener.id,
			// A bare number: the colon belongs inside an address.
			label: shown(listener.port, port => `${port}`),
			port: listener.port,
			// Who reaches the port now, when it is exposed.
			reach: pipe(
				row.exposures,
				Array.findFirst(site => Equal.equals(site.port, listener.port)),
				Option.map(accessLabel)
			)
		}))
	)
	return {
		exposures: Array.map(row.exposures, site => ({
			id: site.id,
			label: pipe(
				site.url,
				Option.map(host),
				Option.getOrElse(() => shown(site.port, port => `Port ${port}`))
			),
			line: site.health === 'quiet' ? undefined : reasonOf(site),
			status: Option.getOrUndefined(Option.liftPredicate(site.health, health => health !== 'quiet')),
			url: Option.getOrUndefined(site.url)
		})),
		ports
	}
}

type Fact = {readonly id: string; readonly label: string; readonly value: string}

function fact(label: string, value: string) {
	return {id: label, label, value} satisfies Fact
}

// The facts under an app's chart: uptime, next run, and each port with who can reach it.
function appFacts(
	row: Row,
	context: {
		readonly endpoints: ReturnType<typeof endpointsOf>
		readonly now: DateTime.Utc
		readonly restartPending: boolean
		readonly restartUnavailable: boolean
		readonly restarts: readonly DateTime.Utc[]
	}
) {
	const item = row.item
	const scheduled = Option.contains(item.scheduled, true)
	const ports = context.endpoints.ports
	// An exposure of no port on the list, such as a site served elsewhere, still says who can reach it.
	const others = Array.filter(row.exposures, site => !Array.some(ports, port => Equal.equals(port.port, site.port)))
	return [
		...(scheduled && Option.isNone(ownerOf(item)) ? [fact('Restarts', 'Not recorded')] : []),
		// A running app's uptime holds its line while the restarts are read, so the facts under it never move down: since its last restart in the hour, else more than the hour.
		...(item.running && (Option.isSome(item.started) || (Option.isSome(ownerOf(item)) && !context.restartUnavailable))
			? [
					fact(
						'Uptime',
						pipe(
							item.started,
							Option.orElse(() => Array.last(context.restarts)),
							Option.match({
								onNone: () => (context.restartPending ? READING : 'More than 1h'),
								// An age, as the list's `up 50m` reads it.
								onSome: at => windowOf(DateTime.distance(at, context.now))
							})
						)
					)
				]
			: []),
		...(scheduled
			? [
					fact(
						'Next run',
						shown(item.next, at => inZone(at, 'minute'))
					)
				]
			: []),
		...Array.match(ports, {
			onEmpty: () =>
				pipe(
					item.port,
					Option.map(port => fact('Port', String.String(port))),
					Option.toArray
				),
			onNonEmpty: Array.map(
				port =>
					({
						id: `port:${port.id}`,
						label: 'Port',
						value: Option.match(port.reach, {onNone: () => port.label, onSome: found => `${port.label} · ${found}`})
					}) satisfies Fact
			)
		}),
		...(Array.isReadonlyArrayNonEmpty(others)
			? [fact('Exposure', pipe(others, Array.map(accessLabel), Array.dedupe, Array.join(' · ')))]
			: [])
	] satisfies readonly Fact[]
}

// Why the hour's processes or restarts may be missing: a read failure applies to both. Report sampler and journal failures separately.
function hourProblems(read: AppRead) {
	const failed = AsyncResult.isFailure(read) && !(isSavedRead(read) && read.waiting)
	const hour = AsyncResult.value(read)
	return {
		hour: failed,
		processes: !failed && Option.exists(hour, found => Option.isSome(found.processError)),
		restarts: !failed && Option.exists(hour, found => Option.isSome(found.restartError))
	}
}

// The app's detail pane: its CPU, processes, facts and endpoints.
export function appDetail(
	row: Row,
	context: {readonly latest: Option.Option<Sample>; readonly now: DateTime.Utc; readonly processesCurrent: boolean},
	read: AppRead,
	processDays: ProcessDaysRead
) {
	const app = AsyncResult.value(read)
	const problems = hourProblems(read)
	const charted = row.item.kind === 'service' || row.item.kind === 'container'
	const endpoints = endpointsOf(row)
	const restartPending = AsyncResult.isInitial(read) || Option.exists(app, Struct.get('restartPending'))
	const restartUnavailable = problems.hour || problems.restarts
	const restarts = Option.match(app, {onNone: Array.empty<DateTime.Utc>, onSome: found => found.restarts})
	return {
		charted,
		cpu: appCpu(row.item, context.latest),
		exposures: endpoints.exposures,
		facts: appFacts(row, {endpoints, now: context.now, restartPending, restartUnavailable, restarts}),
		hourProblem: problems.hour ? Option.some('Couldn’t read process and restart history') : Option.none(),
		item: row.item,
		name: workloadTitle(row.item),
		// Device copies contain restarts but no process history.
		processDays,
		processHour: isSavedRead(read) ? Option.none() : app,
		processProblem: charted && problems.processes ? Option.some('Couldn’t read process history') : Option.none(),
		processTitle: Option.match(row.item.processes, {
			onNone: Function.constant('Processes'),
			onSome: rows =>
				context.processesCurrent
					? `${countFormat.format(rows.length)} active · CPU / RAM`
					: `Last read · ${countOf(rows.length, 'process', 'processes')} · CPU / RAM`
		}),
		processes: charted ? processRows(row.item, context.now, app) : [],
		reason: problemOf(row.item, context.now),
		restartProblem: problems.restarts ? Option.some('Couldn’t read restarts') : Option.none(),
		// The hour's restarts a charted service plots under its CPU and RAM, while they can be read.
		restarts: Option.liftPredicate(
			{at: restarts, pending: restartPending},
			() => charted && Option.isSome(ownerOf(row.item)) && !restartUnavailable
		),
		status:
			Option.contains(row.item.scheduled, true) &&
			!row.item.running &&
			row.item.health === 'quiet' &&
			Option.isSome(row.item.next)
				? {text: 'Scheduled', tone: 'scheduled' as const}
				: itemStatus(row.item)
	}
}

// A minute uses raw observations. The same absolute slot on both ten-day
// plots identifies one coverage-weighted process average.
export type ProcessPick = typeof ProcessPick.Type
export const ProcessPick = Schema.TaggedUnion({
	Day: {label: Schema.String, slot: Schema.Int},
	Live: {},
	Slot: {end: Schema.DateTimeUtc, label: Schema.String, start: Schema.DateTimeUtc}
})

export const LIVE = ProcessPick.cases.Live.make({})

export function processSection(app: ReturnType<typeof appDetail>, pick: ProcessPick) {
	if (ProcessPick.isAnyOf(['Live'])(pick)) {
		return {note: Option.none<string>(), problem: app.processProblem, rows: app.processes, title: app.processTitle}
	}
	const day = Predicate.isTagged(pick, 'Day')
	const title = `Processes · ${pick.label}`
	if (Option.isNone(historyApp(app.item))) {
		return {note: Option.some('Process history unavailable'), problem: Option.none<string>(), rows: [], title}
	}
	const failed = day
		? AsyncResult.isFailure(app.processDays)
		: Option.isSome(app.hourProblem) || Option.isSome(app.processProblem)
	const result = day
		? Option.map(AsyncResult.value(app.processDays), days => processRowsAt(days, pick.slot))
		: Option.map(app.processHour, hour => processRowsBetween(hour, pick))
	const rows = Option.getOrElse(result, Array.empty)
	if (Array.isReadonlyArrayEmpty(rows)) {
		return {
			note: Option.liftPredicate(Option.isNone(result) ? READING : noneOf('process readings'), () => !failed),
			problem: Option.liftPredicate(
				'Couldn’t read process history',
				() => failed && (day || Option.isNone(app.hourProblem))
			),
			rows,
			title
		}
	}
	return {
		note: Option.none<string>(),
		problem: Option.liftPredicate('Couldn’t refresh process history', () => failed),
		rows,
		title: `${pick.label} · Avg CPU / RAM`
	}
}

export function tracesSite(app: {readonly item: InventoryItem}, scopeOrigin: Option.Option<string>, range: string) {
	return Option.map(Option.all({app: scopeApp(app.item), origin: scopeOrigin}), found => {
		const path = `/?app=${found.app}&range=${range}`
		return {path, url: new URL(path, found.origin).href}
	})
}

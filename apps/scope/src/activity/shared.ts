import {
	Array,
	DateTime,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {agoOf, countFormat, countOf, dayOf, inZone, isSameDay} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'

import {MINUTE, SLOTS} from './contract.ts'
import type {Hour, Incident} from './contract.ts'

import type {AppName, TraceId} from '#telemetry/contract.ts'

// The order lines take: failing, then active, then quiet.
const RANK = {active: 1, failing: 0, quiet: 2} satisfies Record<LineState, number>

export function sourceMark(app: string) {
	return Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.replace(app, /-(?:server|web|iphone)$/u, ''))
	)
}

// How a line's stretch is drawn: quiet ink, or red where it reaches a minute with a failed run.
export type Stretch = {readonly failed: boolean; readonly from: number; readonly to: number}

// Where an app stands in the hour: it failed, it ran, or it was quiet.
export type LineState = typeof LineState.Type
export const LineState = Schema.Literals(['failing', 'active', 'quiet'])

// One app's hour: its runs in each minute, oldest first, and the stretches of its line; a quiet app has neither.
export type Line = {
	readonly app: AppName
	readonly failures: number
	// What VoiceOver and a screen reader say for the row.
	readonly label: string
	readonly peak: number
	readonly runs: readonly number[]
	readonly state: LineState
	readonly stretches: readonly Stretch[]
}

function minuteOf(at: DateTime.DateTime) {
	return Math.floor(DateTime.toEpochMillis(at) / MINUTE)
}

// The line's stretches over its minutes, each sharing its ends with its neighbours: a step is red when either of its minutes had a failed run.
export function stretchesOf(failed: readonly boolean[]) {
	return pipe(
		failed,
		Array.zipWith(Array.drop(failed, 1), (here, next) => here || next),
		Array.match({
			onEmpty: Array.empty<Stretch>,
			onNonEmpty: steps =>
				pipe(
					steps,
					Array.map((red, step) => ({red, step})),
					Array.groupWith((left, right) => left.red === right.red),
					Array.map(group => ({
						failed: group[0].red,
						from: group[0].step,
						to: Number.increment(Array.lastNonEmpty(group).step)
					}))
				)
		})
	)
}

// One app's line, with what orders it: when it last failed and how much it ran.
function lineOf(app: Hour['apps'][number], first: number) {
	const byMinute = HashMap.fromIterable(Array.map(app.slots, slot => Tuple.make(slot.at - first, slot)))
	const slots = Array.makeBy(SLOTS, index => HashMap.get(byMinute, index))
	const runs = Array.map(slots, slot => Option.match(slot, {onNone: Function.constant(0), onSome: Struct.get('runs')}))
	const failed = Array.map(slots, slot => Option.exists(slot, found => found.failures > 0))
	const total = Number.sumAll(runs)
	const failures = Number.sumAll(Array.map(app.slots, Struct.get('failures')))
	const ran: LineState = total > 0 ? 'active' : 'quiet'
	const state: LineState = failures > 0 ? 'failing' : ran
	return {
		app: app.name,
		failures,
		label: pipe(
			[
				app.name,
				total > 0 ? countOf(total, 'run', 'runs') : 'No runs',
				failures > 0 ? `${countFormat.format(failures)} failed` : ''
			],
			Array.filter(String.isNonEmpty),
			Array.join(', ')
		),
		newest: pipe(failed, Array.findLastIndex(Function.identity), Option.getOrElse(Function.constant(-1))),
		runs: state === 'quiet' ? [] : runs,
		state,
		stretches: state === 'quiet' ? [] : stretchesOf(failed),
		total
	}
}

// Every app with a mark, and any other app while it fails: the failing first, the newest failure first, then the busiest, then the quiet ones.
export function linesOf(hour: Hour) {
	// Include only visible apps in the scale, so a hidden worker cannot flatten the other lines.
	const rows = pipe(
		hour.apps,
		Array.map(app => lineOf(app, hour.first)),
		Array.filter(line => line.state === 'failing' || Predicate.isNotUndefined(sourceMark(line.app))),
		Array.sort(
			pipe(
				Order.mapInput(Order.Number, (line: ReturnType<typeof lineOf>) => RANK[line.state]),
				Order.combine(Order.mapInput(Order.flip(Order.Number), line => line.newest)),
				Order.combine(Order.mapInput(Order.flip(Order.Number), line => line.total)),
				Order.combine(Order.mapInput(Order.String, line => line.app))
			)
		)
	)
	const peak = Array.reduce(rows, 1, (high, row) => Array.reduce(row.runs, high, Number.max))
	return Array.map(rows, row => ({...Struct.omit(row, ['newest', 'total']), peak}) satisfies Line)
}

// A line as SVG paths over 0…59 by 0…40, scaled to the busiest minute across visible apps: the red stretches after the quiet ones, so a shared end reads red.
export function linePaths(line: Line) {
	return pipe(
		line.stretches,
		Array.sortWith(Struct.get('failed'), Order.Boolean),
		Array.map(stretch => ({
			d: `M${pipe(
				Array.range(stretch.from, stretch.to),
				Array.map(minute => `${minute} ${(38 - ((line.runs[minute] ?? 0) / line.peak) * 35).toFixed(2)}`),
				Array.join('L')
			)}`,
			failed: stretch.failed
		}))
	)
}

// The first minute of the hour an incident is replayed in: the hour around it, or its first three quarters when it lasted longer, never past now.
export function replayFirst(
	incident: {readonly end: DateTime.DateTime; readonly start: DateTime.DateTime},
	now: DateTime.DateTime
) {
	const start = minuteOf(incident.start)
	const end = minuteOf(incident.end)
	return Number.min(
		end - start >= SLOTS ? start - SLOTS / 4 : Math.floor((start + end) / 2) - SLOTS / 2,
		minuteOf(now) - Number.decrement(SLOTS)
	)
}

// The hour a replay shows, as a clock reads it, its day first when it is not today: `Dec 5 · 14:02–15:02`.
export function replayTitle(first: number, now: DateTime.DateTime) {
	const from = DateTime.makeUnsafe(first * MINUTE)
	const until = DateTime.makeUnsafe((first + SLOTS) * MINUTE)
	const hours = `${inZone(from, 'minute')}–${inZone(until, 'minute')}`
	return isSameDay(from, now) ? hours : `${dayOf(from, now)} · ${hours}`
}

// An incident's row: its app's mark, the operation that failed and how long ago it last did; why it failed waits for a tap.
export function incidentRows(incidents: readonly Incident[], now: DateTime.DateTime) {
	return Array.map(incidents, incident => {
		const ago = agoOf(incident.end, now)
		return {
			ago,
			app: incident.app,
			// Why it failed: the span it broke at, unless that is the operation itself, over what it said, unless that only repeats the span; or what it said alone.
			cause: pipe(
				incident.span,
				Option.filter(span => span !== incident.name),
				Option.map(span => ({
					line: Option.getOrUndefined(Option.filter(incident.error, error => error !== span)),
					name: span,
					span: true
				})),
				Option.orElse(() => Option.map(incident.error, error => ({line: undefined, name: error, span: false}))),
				Option.getOrUndefined
			),
			id: `incident:${incident.trace}` as const,
			incident,
			label: `${incident.app}, ${incident.name}, ${ago}`,
			name: incident.name,
			trace: incident.trace
		}
	})
}

// How many incidents the home lists at first, and how many more each Show older adds.
export const INCIDENT_PAGE = 5

// The incidents the home lists: the newest `shown`, and down to the chosen one wherever it falls, with how many older wait and how many the next page adds.
export function incidentPage<A extends {readonly trace: TraceId}>(
	rows: readonly A[],
	shown: number,
	chosen: Option.Option<TraceId>
) {
	const listed = Array.take(
		rows,
		pipe(
			chosen,
			Option.flatMap(id => Array.findFirstIndex(rows, row => row.trace === id)),
			Option.match({onNone: Function.constant(0), onSome: Number.increment}),
			Number.max(shown)
		)
	)
	return {
		more: Number.min(rows.length - listed.length, INCIDENT_PAGE),
		older: rows.length - listed.length,
		rows: listed
	}
}

// The row that lists a page more of the older incidents.
export function olderLabel(more: number) {
	return `Show ${countFormat.format(more)} older`
}

// The incident a trace names, among the ten days held.
export function incidentOf(incidents: readonly Incident[], trace: Option.Option<TraceId>) {
	return Option.flatMap(trace, id => Array.findFirst(incidents, incident => incident.trace === id))
}

// An app's name as its own title writes it, such as OPM.
export function appTitle(app: string) {
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, app)) ?? String.capitalize(app)
}

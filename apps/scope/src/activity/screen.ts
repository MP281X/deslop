import {Array, Boolean, Duration, Function, Number, Option, Order, Record, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {HEADROOM, bars, momentOf} from '@deslop/components/board'
import type {Scheme} from '@deslop/components/styles'
import {systemColor, systemTextColor} from '@deslop/components/system-colors'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {compactCountOf, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeRoute, rangeOf} from '#reads'
import type {Search} from '#reads'

import {SLOTS} from './contract.ts'
import type {Activity} from './contract.ts'

import {Message, diagnosticsFor, directorySource, pickedTraceOf, routeDepth} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {AppName, Runtime} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

// The system colour each app takes, as its dark one and the place of its light one in the palette.
const APP_COLORS: Readonly<Record<string, {readonly dark: string; readonly index: number}>> = {
	auth: {dark: '#5e5ce6', index: 6},
	deploy: {dark: '#0a84ff', index: 0},
	gateway: {dark: '#ff375f', index: 1},
	opm: {dark: '#ffd60a', index: 10},
	portfolio: {dark: '#66d4cf', index: 5},
	scope: {dark: '#ff9f0a', index: 2},
	stash: {dark: '#bf5af2', index: 3},
	trips: {dark: '#64d2ff', index: 8}
}
// The system colours no app above has, for any other app in the order of its name.
const SPARE = [7, 4, 11, 9]
const NONE = {failures: 0, runs: 0}

export const MARKS = {
	auth: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAFZZYbS4xMjL1oaKldzf5kNNYbK+2cnR5ZyrynB9mRYWHYeVsjrhxtAAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACMSURBVDjLxc1JDsMwCEDRQFwG2/c/b4vtpJECdFGpZcHmP8G2/XYAIAeI+54RQMwJYClGHh9AKREga6b8J8SMhZleJ8DPE9h2AIlYW4AcoDLJukN3oCeZj+gO9HKFpZIDTiK1uqC1QSxHoNmVGgJtY38DNAa958BET8GVBOBNQnCQkd2+SJInSfM/5gnFjAqHEobgPwAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	deploy:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAC1AZpeu41tbbLLB6EpKXn6c2CQkNVRvpRYWHfLZjLS4xGuHvs6PcYoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACBSURBVDjL3dE7EoAgDEVRouGn7H+9EiIQBkKvKblnXoMxvzs4DthnOthnjXA+8y1Jz2sCiPRmrUbAYSFWI+DcSLynjgEaiDF24kvHECS4rthWapbA0UZbefMIMrlvXqlZgJSY8EqYAInUVxZAEgUI0gBMP/ISJXei5ko2mck2f/Qe0lcHdT1JQZkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	gateway:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAhUExURQAAAB4eK1tbbG1seSQkNUpKXl8sRdJ+md+VqZxUczg4Sla3Ns4AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACSSURBVDjLzdBLDsQgCABQAUXr/Q9c0MRai3TRZDKsjLzwC+FfApDIyxPFGMEBSfKIuCcpJUL0SHolwPmFcM4+4VyOwyMNsNOogcIzAVhBkbiIHO/Z4iJ6OwNwJ7rRevwOQiftvYyJ+okqhXR8v2TVz16U2QCh1jqamkBqjL1t8Bz4AxgbbWLeyI55o10NcPO/jhP26gYCqnTVogAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	opm: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	portfolio:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAJUExURQAAAP1zVwUFBckRjCIAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAABsSURBVDjLndFREoAgCARQlvsfusYoMVsC+NN9jqAiXwXoWcJrA7a8d0fcAbYL0sGMoR3g4gGi8xzMuAOu96MXrHEPAA5IHQAL2F0FzE5L4OU0HoU/Ve4vgvMpYO3z/4iAG18JCONf4Np/VA4cgRoCtKdBfDUAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII=',
	scope:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAnUExURQAAAE5vcrzm5qPU1dr39xYWHXekp1ZZYbS4xPLZjMjL1oaKlZ6irQv2SroAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACCSURBVDjLzc9RDoAwCANQGCqTef/zOnQmmkD91P72pQGiH4VLYdjLVCBhEUxY5hmSDgokvgDJARAZ4CLTwumCR5YMDIJAviBvCyKCFp4kBHeSACKtTtYUqNXanMRAzRw07SQC1QYw0xBs2yEcdBJecBJPa+EPF+lnKFFKUH0SWH+SHTHlBl8YUhIpAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw1UDmJAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMKQdXpgAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDzCH9HAAAAAElFTkSuQmCC',
	stash:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAhUExURQAAAH9hOvbXovj16v/tz+bDhLiSW9Csc8C9rZxUc9J+mVvd2yMAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAAB3SURBVDjL5dJHEoAgDEBRQgnE+x9YkJZowL1m+x9lGIz54QDss80D+7wmI+tEZIXM4PI8CXjvR9YIhFCJk8IyIMlVPWLfA2LgpOeE44wYOWk5JcuuKUjORJTmETdSVh9EsnNSdseclfesBBd5kHVuBN9+xT5/dE7LnwQaoX9t7gAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMNVA5iQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDCkHV6YAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAw8wh/RwAAAABJRU5ErkJggg==',
	trips:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAwUExURQAAAB4eK1tbbEpKXm1seYlFKrS4xP6+l4aKlSQkNf+gZv/ZwctxRR8eJkNDTllYZFPcmfIAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACESURBVDjLzdIxDsAgCAXQ2qpYBbz/bYvUdKkwy+DyX34wehx7TTiDD64YfZKySxJALsUkEisAEHIvQG1tglzuJahKZk1agkm05k9q/cjIoeEC4NfSEE0wCKID5MBdAUV+72CC3skFQuRJXfC+upbIMJv/RkFnssBYl4nsXNd14rnuXvMA51cL2IyqEO0AAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='
} satisfies Record<string, string>

export function sourceMark(app: string) {
	return Option.getOrUndefined(Record.get<string, string>(MARKS, app))
}

// The place of an app's colour in the palette of the scheme, and its dark colour.
function paletteOf(name: string, apps: readonly string[]) {
	return pipe(
		APP_COLORS,
		Record.get(name),
		Option.match({
			onNone: () => ({
				dark: undefined,
				index: pipe(
					Array.filter(apps, app => !Record.has(APP_COLORS, app)),
					Array.sort(Order.String),
					Array.findFirstIndex(app => app === name),
					Option.getOrElse(Function.constant(0)),
					spare => SPARE[spare % SPARE.length] ?? 7
				)
			}),
			onSome: own => ({dark: own.dark, index: own.index})
		})
	)
}

// An app's system colour, for bars and marks.
export function appColor(scheme: Scheme, name: string, apps: readonly string[]) {
	const palette = paletteOf(name, apps)
	if (scheme === 'dark' && palette.dark !== undefined) return palette.dark
	return systemColor(scheme, palette.index)
}

// An app's colour for text, its accessible variant of the system colour.
export function appTextColor(scheme: Scheme, name: string, apps: readonly string[]) {
	const palette = paletteOf(name, apps)
	if (scheme === 'dark' && palette.dark !== undefined && palette.dark !== systemColor('dark', palette.index)) {
		return palette.dark
	}
	return systemTextColor(scheme, palette.index)
}

// How many runs and how many of them failed.
export type Use = {readonly failures: number; readonly runs: number}

export type Moment = Use & {readonly apps: Readonly<Record<string, Use>>}

export type Row = {
	readonly app: AppName
	readonly name: string
	readonly runtime: Runtime
	readonly slots: readonly (Use & {readonly p50: Duration.Duration})[]
}

export type Board = {
	readonly apps: readonly AppName[]
	// The slot number of index 0: slots are whole multiples of the slot length, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Moment[]
	// The index of the busiest moment.
	readonly peak: number
	readonly rows: readonly Row[]
	// One slot's length in milliseconds.
	readonly slot: number
}

// The activity's slots as the board's 60, the busiest operations beside them.
export function boardOf(activity: Activity) {
	function indexed<A extends {readonly at: number}>(slots: readonly A[]) {
		return Array.makeBy(SLOTS, index => Array.findFirst(slots, slot => slot.at - activity.first === index))
	}
	const byApp = Array.map(activity.apps, app => ({name: app.name, slots: indexed(app.slots)}))
	const moments = Array.makeBy(SLOTS, index => {
		const apps = Record.fromIterableWith(byApp, app => [
			app.name,
			Option.getOrElse(Option.flatten(Option.fromUndefinedOr(app.slots[index])), Function.constant(NONE))
		])
		return {
			apps,
			failures: Number.sumAll(Array.map(Record.values(apps), use => use.failures)),
			runs: Number.sumAll(Array.map(Record.values(apps), use => use.runs))
		} satisfies Moment
	})
	return {
		apps: pipe(
			activity.apps,
			Array.map(app => app.name),
			Array.sort(Order.String)
		),
		first: activity.first,
		moments,
		peak: pipe(
			moments,
			Array.map((moment, index) => ({index, runs: moment.runs})),
			Array.reduce({index: SLOTS - 1, runs: 0}, (best, next) =>
				Boolean.match(next.runs > best.runs, {onFalse: Function.constant(best), onTrue: Function.constant(next)})
			),
			point => point.index
		),
		rows: Array.map(activity.operations, operation => ({
			app: operation.app,
			name: operation.name,
			runtime: operation.runtime,
			slots: Array.map(indexed(operation.slots), slot =>
				Option.match(slot, {
					onNone: () => ({...NONE, p50: Duration.zero}),
					onSome: found => ({failures: found.failures, p50: found.p50Ms, runs: found.runs})
				})
			)
		})),
		slot: activity.slot
	} satisfies Board
}

// The time a slot starts: the server groups run starts into whole multiples of the slot length from the epoch, and the label names that same slot; ranges of days name dates, the others the time of day.
export function momentLabel(board: Board, range: TimeFrame, index: number) {
	return momentOf(range, board.slot, (board.first + index) * board.slot)
}

// Labels along the time axis, five of the slots and the last one "now".
export function ticksOf(board: Board, range: TimeFrame) {
	return Array.makeBy(5, step => {
		const x = Number.round(((SLOTS - 1) * step) / 4, 0)
		return {
			label: Boolean.match(x === SLOTS - 1, {
				onFalse: () => momentLabel(board, range, x),
				onTrue: Function.constant('now')
			}),
			x
		}
	})
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < SLOTS)
}

// The ones that failed first, then the ones with most runs.
const busiest = pipe(
	Order.flip(Order.Number),
	Order.mapInput((use: Use) => use.failures),
	Order.combine(Order.mapInput(Order.flip(Order.Number), (use: Use) => use.runs))
)

// What the operations did at the index, busiest first.
export function rowsAt(board: Board, index: number) {
	return pipe(
		board.rows,
		Array.map((row, at) => ({...row, ...(row.slots[index] ?? {...NONE, p50: Duration.zero}), at})),
		Array.sort(busiest)
	)
}

// The busiest operations of each app under that app's figures at the index; the apps stay in the order of the whole range's failures and runs, so scrubbing moves figures and never the groups.
export function groupsAt(board: Board, index: number) {
	const rows = Array.groupBy(rowsAt(board, index), row => row.app)
	return pipe(
		board.rows,
		Array.groupBy(row => row.app),
		Record.map(own => ({
			failures: Number.sumAll(Array.flatMap(own, row => Array.map(row.slots, slot => slot.failures))),
			runs: Number.sumAll(Array.flatMap(own, row => Array.map(row.slots, slot => slot.runs)))
		})),
		Record.toEntries,
		Array.sortWith(entry => entry[1], busiest),
		Array.map(entry => ({app: entry[0], rows: rows[entry[0]] ?? [], ...(board.moments[index]?.apps[entry[0]] ?? NONE)}))
	)
}

export function countLabel(value: number) {
	return compactCountOf(value)
}

export function latencyLabel(row: {readonly p50: Duration.Duration; readonly runs: number}) {
	if (row.runs <= 0) return '—'
	return durationOf(row.p50)
}

function peakOf(values: readonly number[]) {
	return Array.reduce(values, 0, Number.max)
}

// The bars of the whole chart, runs up and failures down with each app in its colour, and of each busy operation's, every chart on its own scale.
export function barsOf(board: Board, colorOf: (app: string) => string) {
	const runsPeak = peakOf(Array.map(board.moments, moment => moment.runs))
	const failuresPeak = peakOf(Array.map(board.moments, moment => moment.failures))
	function parts(moment: Moment, read: (use: Use) => number) {
		return Array.map(board.apps, app => ({color: colorOf(app), value: read(moment.apps[app] ?? NONE)}))
	}
	return {
		failuresPeak,
		failuresScale: Number.max(1, failuresPeak * HEADROOM),
		rows: Array.map(board.rows, row => {
			const runs = peakOf(Array.map(row.slots, slot => slot.runs))
			const failures = peakOf(Array.map(row.slots, slot => slot.failures))
			const color = colorOf(row.app)
			return {
				down: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color, value: slot.failures}], Number.max(1, failures), slot.failures / Number.max(1, failures))
				),
				up: Array.flatMap(row.slots, (slot, at) =>
					bars(at, [{color, value: slot.runs}], Number.max(1, runs), slot.runs / Number.max(1, runs))
				)
			}
		}),
		runsPeak,
		runsScale: Number.max(1, runsPeak * HEADROOM),
		total: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.failures),
					Number.max(1, failuresPeak * HEADROOM),
					moment.failures / Number.max(1, failuresPeak)
				)
			),
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					parts(moment, use => use.runs),
					Number.max(1, runsPeak * HEADROOM),
					moment.runs / Number.max(1, runsPeak)
				)
			)
		}
	}
}

// What the figures beside the chart read at a moment, for each name the header or the rail gives them.
export function figuresAt(board: Board, index: number) {
	const moment = board.moments[index] ?? {apps: {}, ...NONE}
	const ring = Boolean.match(moment.runs <= 0, {
		onFalse: () => Number.clamp(moment.failures / moment.runs, {maximum: 1, minimum: 0}),
		onTrue: Function.constant(0)
	})
	const percent = ring * 100
	return {
		failed: countLabel(moment.failures),
		rate: pipe(
			[
				{hit: moment.runs <= 0, label: '—'},
				{hit: percent === 0, label: '0%'},
				{hit: percent < 1, label: '<1%'}
			],
			Array.findFirst(found => found.hit),
			Option.match({onNone: () => `${Number.round(percent, 0)}%`, onSome: found => found.label})
		),
		ring,
		runs: countLabel(moment.runs)
	}
}

// Whether any app ran in the range.
export function quiet(board: Board) {
	return Array.every(board.moments, moment => moment.runs === 0)
}

// The URL of the home, which shows what the apps did: no app, operation or trace chosen.
export function homeSearch(search: Search) {
	return {
		operation: Option.none(),
		pane: Option.none(),
		range: search.range,
		side: Option.none(),
		source: Option.none(),
		span: Option.none(),
		trace: Option.none()
	} satisfies Search
}

// The URL of the full list of operations, quiet ones included, which the home's icon opens: of every app, or of the one the URL names.
export function listSearch(search: Search): Search {
	return {
		...homeSearch(search),
		...Option.match(directorySource(search), {
			onNone: () => ({all: '1' as const}),
			onSome: source => ({source: Option.some(source)})
		}),
		pane: Option.some('Operations' as const)
	}
}

// What the screen has read once the route changes: a new range drops the overview of the old one, and the board stays with its figures unread until the new range answers.
export function readsOnRoute(model: Model, route: ScopeRoute) {
	if (rangeOf(model.route.search) === rangeOf(route.search)) return {overview: model.overview}
	return {overview: AsyncResult.initial()}
}

// What the model keeps of an activity read: the board held stays, with its figures unread, while the range just chosen is on its way, and under a failure that is not a refusal.
export function activityRead(model: Model, message: {readonly range: TimeFrame; readonly result: Model['activity']}) {
	const held = AsyncResult.value(model.activity)
	const plain = {activity: message.result, activityRange: message.range}
	if (Option.isNone(held) || Option.isSome(AsyncResult.value(message.result))) return plain
	if (AsyncResult.isInitial(message.result)) return {}
	if (!AsyncResult.isFailure(message.result) || isDeniedCause(message.result.cause)) return plain
	const previous = Option.map(held, AsyncResult.success)
	return {activity: AsyncResult.failureWithPrevious(message.result.cause, {previous})}
}

// A figure of the board, unread while the board shows another range or its read has failed.
export function figureText(unread: boolean, text: string) {
	return Boolean.match(unread, {onFalse: Function.constant(text), onTrue: Function.constant('—')})
}

// What the screen reads: the account, the overview and the home's activity of the range, the picked trace and its diagnostics, and the route.
export function subscriptionsOf(model: Model, iphone: boolean) {
	const trace = Option.getOrUndefined(pickedTraceOf(model))
	return [
		Subscription.make(
			'Scope/Account',
			Stream.unwrap(
				ScopeReads.useSync(reads =>
					observeRead(reads.account, result => Message.Account({result, savedSignOut: reads.savedSignOut()}))
				)
			)
		),
		...diagnosticSubscriptions(diagnosticsFor(model), Message.Diagnostic),
		routeDepth(model.route, iphone) !== undefined &&
			Subscription.make('Scope/Overview', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		routeDepth(model.route, iphone) !== undefined &&
			Subscription.make('Scope/Activity', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.activity(range)),
					result => Message.Activity({range, result})
				)
			),
		trace !== undefined &&
			Subscription.make('Scope/Trace', trace, id =>
				observeRead(
					ScopeReads.useSync(reads => reads.trace(id)),
					result => Message.TraceRead({id, result})
				)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}

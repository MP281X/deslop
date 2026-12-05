import {Array, Boolean, DateTime, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars, timeFormat} from '@deslop/components/board'
import {compactCountOf, countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {AuthScreen} from '#app'
import {isBoard, rangeOf, readValue} from '#reads'

import type {SignedAccount} from '#identity/contract.ts'
import type {Model} from '#identity/screen.ts'
import {Mark, personRow, problem} from '#people/screen.ts'
import {activityOf} from '#sessions/screen.ts'
import {SLOTS, SLOT_MINUTES, browserOf, deviceOf} from '#sessions/shared.ts'

const MINUTE = 60_000
// The ticks the time axis names, the last one "now".
const TICKS = 5
// A device's colour, kept the same whichever devices a person has: Apple's full system colours, by index.
const DEVICE_COLORS: Readonly<Record<string, number>> = {Android: 7, Linux: 10, Mac: 3, Windows: 8, iPad: 4, iPhone: 0}
const BROWSER_COLOR = 11
const NONE = {allowed: 0, denied: 0}
// The count from which the header shortens a figure.
const COMPACT_FROM = 10_000_000

// What the refused half of every chart is drawn in.
export const DENIED_COLOR = 9

export const RANGES = Array.reverse(TimeFrame.literals)

// The screens that carry the home: a person's own, and an admin's directory.
export type HomeScreen = Extract<AuthScreen, {readonly home: unknown}>

export type Count = {readonly allowed: number; readonly denied: number}

export type BoardRow = {
	readonly address: string
	readonly browser: ReturnType<typeof browserOf>
	readonly color: number
	readonly counts: readonly Count[]
	readonly current: boolean
	readonly device: string
	readonly id: string
	readonly seen?: string
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	// The time the slots end at and how long the window is, for the time axis.
	readonly end: number
	readonly length: number
	readonly devices: readonly {readonly allowed: readonly number[]; readonly color: number; readonly name: string}[]
	readonly moments: readonly Count[]
	// The index of the busiest moment.
	readonly peak: number
	readonly rows: readonly BoardRow[]
	readonly slots: number
}

function sum(counts: readonly Count[]) {
	return {
		allowed: Number.sumAll(Array.map(counts, count => count.allowed)),
		denied: Number.sumAll(Array.map(counts, count => count.denied))
	}
}

export function totalOf(count: Count) {
	return count.allowed + count.denied
}

function colorIndex(device: string) {
	return pipe(
		DEVICE_COLORS,
		Record.get(device),
		Option.getOrElse(() => BROWSER_COLOR)
	)
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < board.slots)
}

export function momentAt(board: Board, index: number) {
	return board.moments[index] ?? NONE
}

// The share of a moment's requests that were refused, as a fill of 0...1.
export function shareOf(count: Count) {
	if (totalOf(count) <= 0) return 0
	return count.denied / totalOf(count)
}

// A request count for the header: whole up to the millions, shortened beyond, so it stays on one line at the narrowest width.
export function figureOf(value: number) {
	if (value < COMPACT_FROM) return countOf(value)
	return compactCountOf(value)
}

export function shareLabel(count: Count) {
	return `${Number.round(shareOf(count) * 100, 0)}%`
}

// The bars of the chart over every session, requests up stacked by device and refused ones down, and of each session's own, all on one scale per half so the charts line up.
export function barsOf(board: Board, color: (index: number) => string, denied: string) {
	const upMax = Array.reduce(board.moments, 1, (most, moment) => Number.max(most, moment.allowed))
	const downMax = Array.reduce(board.moments, 1, (most, moment) => Number.max(most, moment.denied))
	const rowUp = Array.reduce(board.rows, 1, (most, row) =>
		Array.reduce(row.counts, most, (peak, count) => Number.max(peak, count.allowed))
	)
	const rowDown = Array.reduce(board.rows, 1, (most, row) =>
		Array.reduce(row.counts, most, (peak, count) => Number.max(peak, count.denied))
	)
	return {
		all: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color: denied, value: moment.denied}], downMax * HEADROOM, moment.denied / downMax)
			),
			downScale: downMax,
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					Array.map(board.devices, device => ({color: color(device.color), value: device.allowed[at] ?? 0})),
					upMax * HEADROOM,
					moment.allowed / upMax
				)
			),
			upScale: upMax
		},
		rows: Record.fromIterableWith(board.rows, row => [
			row.id,
			{
				down: Array.flatMap(row.counts, (count, at) =>
					bars(at, [{color: denied, value: count.denied}], rowDown, count.denied / rowDown)
				),
				up: Array.flatMap(row.counts, (count, at) =>
					bars(at, [{color: color(row.color), value: count.allowed}], rowUp, count.allowed / rowUp)
				)
			}
		])
	}
}

// What a slot holds, in words and short, so a chart says what each bar sums.
export function bucketOf(range: TimeFrame) {
	const minutes = SLOT_MINUTES[range]
	const hours = minutes / 60
	if (minutes < 60) {
		return {
			short: `${minutes}m`,
			words: Boolean.match(minutes === 1, {onFalse: () => `${minutes} minutes`, onTrue: Function.constant('minute')})
		}
	}
	return {
		short: `${hours}h`,
		words: Boolean.match(hours === 1, {onFalse: () => `${hours} hours`, onTrue: Function.constant('hour')})
	}
}

// The time a slot's index stands for.
export function momentLabel(board: Board, range: TimeFrame, index: number) {
	return timeFormat(range).format(board.end - board.length + (board.length / board.slots) * index)
}

// Labels along the time axis, the last one "now"; a span of days names dates, a day the hour.
export function ticksOf(board: Board, range: TimeFrame) {
	return Array.makeBy(TICKS, tick => {
		const x = Number.round((tick * (board.slots - 1)) / (TICKS - 1), 0)
		return {
			label: Boolean.match(x === board.slots - 1, {
				onFalse: () => momentLabel(board, range, x),
				onTrue: Function.constant('now')
			}),
			x
		}
	})
}

// What the home draws: the board of a signed-in person's sessions and what they asked for, or why there is none yet.
export function homeOf(model: Model, now: DateTime.Utc, viewer?: SignedAccount) {
	const range = rangeOf(model.route)
	const sessions = Option.getOrUndefined(readValue(model.sessions))
	const requests = Option.getOrUndefined(readValue(model.requests))
	return {
		board: Boolean.match(isBoard(model.route) && sessions !== undefined && viewer !== undefined, {
			onFalse: Function.constUndefined,
			// The requests of a range as slots, newest last, and what each session and device sent in them.
			onTrue: () => {
				const slots = SLOTS[range]
				const slot = SLOT_MINUTES[range] * MINUTE
				const first = Math.floor(DateTime.toEpochMillis(now) / slot) - (slots - 1)
				const bySession = Array.groupBy(requests ?? [], request => request.session)
				const rows = Array.map(sessions ?? [], session => {
					const slotted = Array.groupBy(bySession[session.id] ?? [], request =>
						String.String(Math.floor(DateTime.toEpochMillis(request.at) / slot) - first)
					)
					const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
					return {
						address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
						browser: browserOf(session.browser),
						color: colorIndex(device),
						counts: Array.makeBy(slots, index => sum(slotted[String.String(index)] ?? [])),
						current: session.current,
						device,
						id: session.id,
						...Option.match(session.lastActivityAt, {
							onNone: Function.constant({}),
							onSome: at => ({seen: activityOf(at, now)})
						})
					} satisfies BoardRow
				})
				const moments = Array.makeBy(slots, index => sum(Array.map(rows, row => row.counts[index] ?? NONE)))
				return {
					devices: pipe(
						rows,
						Array.groupBy(row => row.device),
						Record.toEntries,
						Array.map(entry => ({
							allowed: Array.makeBy(slots, index =>
								Number.sumAll(Array.map(entry[1], row => row.counts[index]?.allowed ?? 0))
							),
							color: colorIndex(entry[0]),
							name: entry[0]
						})),
						Array.sort(Order.mapInput(Order.Number, (device: {readonly color: number}) => device.color))
					),
					end: (first + slots) * slot,
					first,
					length: slots * slot,
					moments,
					peak: pipe(
						moments,
						Array.reduce({index: slots - 1, total: 0}, (best, moment, index) =>
							Boolean.match(totalOf(moment) > best.total, {
								onFalse: Function.constant(best),
								onTrue: Function.constant({index, total: totalOf(moment)})
							})
						),
						best => best.index
					),
					rows,
					slots
				} satisfies Board
			}
		}),
		empty: requests !== undefined && Array.isReadonlyArrayEmpty(requests),
		loading: AsyncResult.isInitial(model.sessions) || AsyncResult.isInitial(model.requests),
		notices: [...problem(model.sessions, 'sessions'), ...problem(model.requests, 'requests')],
		// Whose home it is: their picture, name, and what they are and how many sessions they have.
		profile: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(viewer), found => {
				const person = personRow(found)
				const avatar = Option.liftPredicate(person.mark, Mark.isAnyOf(['Avatar']))
				const count = sessions?.length ?? 0
				return {
					initial: Option.match(avatar, {onNone: Function.constant(''), onSome: mark => mark.initial}),
					line: `${Boolean.match(found.role === 'Admin', {onFalse: Function.constant('member'), onTrue: Function.constant('admin')})} · ${count} ${Boolean.match(count === 1, {onFalse: Function.constant('sessions'), onTrue: Function.constant('session')})}`,
					name: person.item.title,
					...pipe(
						avatar,
						Option.flatMapNullishOr(mark => mark.url),
						Option.match({onNone: Function.constant({}), onSome: url => ({url})})
					)
				}
			})
		),
		range,
		// Whether the requests have arrived: until they have, a count of them is unknown, not none.
		requested: requests !== undefined,
		shown: isBoard(model.route)
	}
}

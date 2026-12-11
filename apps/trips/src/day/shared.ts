import {Array, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import type {Glyph} from '#activities/contract.ts'
import type {Mode} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, departureOf, endsOf, gateAt, isBooked, postOf, titleOf} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, divertedOf, landingDelayOf, spanLabel} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const TRAIN_GLYPH = 'train.side.front.car'
const MODE_GLYPHS = {flight: 'airplane', train: TRAIN_GLYPH} satisfies Record<Mode, Glyph>

// One thing the day waits for: its moment, its leg, and the words the countdown to it is told with.
export type DayStep = {
	at: DateTime.Utc
	// Under the train or flight: the seat, and the gate or platform once posted.
	detail: string
	detailWarn: boolean
	glyph: Glyph
	leg: number
	// Beside the countdown: the connection after the leg, if any.
	next: string
	problem: Option.Option<string>
	verb: string
}

// The day as one line: on the ground between legs, moving during them.
type DayLine = {
	end: DateTime.Utc
	parts: readonly {from: DateTime.Utc; moving: boolean; to: DateTime.Utc}[]
	start: DateTime.Utc
	ticks: readonly DateTime.Utc[]
}

function joined(parts: readonly string[]) {
	return pipe(parts, Array.filter(String.isNonEmpty), Array.join(' · '))
}

// Every step of the day in order, as worded now.
export function dayStepsOf(journey: Journey, now: DateTime.Utc) {
	return Array.flatMap(journey, (flight, index) => {
		const next = Array.get(journey, index + 1)
		const train = flight.mode === 'train'
		const title = titleOf(flight)
		// The seats still booked, a train's told apart from the coaches they are saved after: "7 9A" and "7 9B" are coach 7, seats 9A and 9B.
		const booked = pipe(
			flight.travellers,
			Array.filter(isBooked),
			Array.flatMap(traveller => Option.toArray(traveller.seat)),
			Array.dedupe,
			Array.map(seat => (train ? String.split(seat, ' ') : [seat]))
		)
		const seating = {
			coaches: pipe(
				booked,
				Array.map(part => pipe(part, Array.dropRight(1), Array.join(' '))),
				Array.filter(String.isNonEmpty),
				Array.dedupe
			),
			seats: Array.flatMap(booked, part => Array.takeRight(part, 1))
		}
		const seats = Array.join(seating.seats, ' ')
		const coach = Option.liftPredicate(`Coach ${Array.join(seating.coaches, ', ')}`, () =>
			Array.isReadonlyArrayNonEmpty(seating.coaches)
		)
		const posts = postOf(flight)
		const gate = gateAt(flight, now)
		const where = Option.map(gate.current, found => `${posts} ${found}`)
		const moved = Option.flatMap(gate.current, current =>
			Option.map(gate.previous, before => `${posts} moved from ${before} to ${current}`)
		)
		// What went wrong with the leg, which every step of it tells before anything else.
		const trouble = Option.firstSomeOf([
			Option.liftPredicate(`${title} is cancelled`, () => cancelledOf(flight)),
			Option.liftPredicate(`${title} is diverted`, () => divertedOf(flight))
		])
		const departs = departureOf(flight)
		const arrives = arrivalOf(flight)
		const seated = train ? joined([Option.getOrElse(coach, Function.constant('')), seats]) : seats
		const placed = joined([Option.getOrElse(where, Function.constant('')), seated])
		const boards = {
			at: boardsAt(flight),
			detail: joined([Option.getOrElse(where, () => `${posts} —`), seats]),
			detailWarn: Option.isSome(moved),
			glyph: 'door.left.hand.open',
			leg: index,
			next: '',
			problem: Option.orElse(trouble, () => moved),
			verb: 'Boarding in'
		} satisfies DayStep
		const flies = {
			at: departs,
			detail: placed,
			detailWarn: false,
			glyph: 'figure.walk',
			leg: index,
			next: '',
			problem: trouble,
			verb: 'Departs in'
		} satisfies DayStep
		const rides = {
			at: departs,
			detail: placed,
			detailWarn: Option.isSome(moved),
			glyph: TRAIN_GLYPH,
			leg: index,
			next: '',
			problem: Option.firstSomeOf([
				trouble,
				moved,
				Option.liftPredicate(`${delayOf(flight)} min late`, () => delayOf(flight) >= 5)
			]),
			verb: 'Departs in'
		} satisfies DayStep
		const landing = landingDelayOf(flight)

		const change = pipe(
			Option.filter(next, found => !cancelledOf(found)),
			Option.flatMap(found => Option.map(changeOf(flight, found), time => ({found, time}))),
			Option.filter(pair => pair.time.tight),
			Option.map(pair =>
				Duration.isLessThanOrEqualTo(pair.time.now, Duration.zero)
					? `${titleOf(pair.found)} may leave before ${title} lands`
					: `${spanLabel(pair.time.now)} to change`
			)
		)
		const arrival = {
			at: arrives,
			detail: seated,
			detailWarn: false,
			glyph: train ? TRAIN_GLYPH : 'airplane',
			leg: index,
			next: Option.match(next, {
				onNone: Function.constant(''),
				onSome: found => `Then ${titleOf(found)} · ${clockIn(departureOf(found), found.from.timeZone)}`
			}),
			problem: Option.firstSomeOf([
				trouble,
				change,
				Option.liftPredicate(`${landing} min late`, () => train && landing >= 5)
			]),
			verb: train ? 'Arrives in' : 'Lands in'
		} satisfies DayStep
		return [...(train ? [rides] : [boards, flies]), arrival] satisfies DayStep[]
	})
}

// Each leg as the Dynamic Island draws it beside the camera.
export function dayLegsOf(journey: Journey) {
	return Array.map(journey, flight => ({
		arrives: clockIn(arrivalOf(flight), flight.to.timeZone),
		departs: clockIn(departureOf(flight), flight.from.timeZone),
		...endsOf(flight),
		glyph: MODE_GLYPHS[flight.mode],
		title: titleOf(flight)
	}))
}

// When the day's activity ends: a quarter of an hour after the last arrival.
export function dayEndOf(journey: Journey) {
	return DateTime.addDuration(arrivalOf(Array.lastNonEmpty(journey)), Duration.minutes(15))
}

// What the activity shows once every step passed: how and when the day ended.
export function dayDoneOf(journey: Journey) {
	const last = Array.lastNonEmpty(journey)
	const train = last.mode === 'train'
	return {
		at: clockIn(arrivalOf(last), last.to.timeZone),
		glyph: train ? TRAIN_GLYPH : 'airplane.arrival',
		verb: train ? 'Arrived' : 'Landed'
	} satisfies {at: string; glyph: Glyph; verb: string}
}

export function dayLineOf(journey: Journey, steps: readonly DayStep[]) {
	const start = pipe(
		Array.head(steps),
		Option.map(step => step.at),
		Option.getOrElse(() => departureOf(Array.headNonEmpty(journey)))
	)
	const parts = Array.flatMap(journey, (flight, index) => [
		{
			from: pipe(journey, Array.get(index - 1), Option.match({onNone: () => start, onSome: arrivalOf})),
			moving: false,
			to: departureOf(flight)
		},
		{from: departureOf(flight), moving: true, to: arrivalOf(flight)}
	])
	// The line marks a step between its legs' ends, such as boarding, with a tick; the ends are already where the line turns.
	const marked = Array.flatMap(journey, flight => [
		DateTime.toEpochMillis(departureOf(flight)),
		DateTime.toEpochMillis(arrivalOf(flight))
	])
	return {
		end: arrivalOf(Array.lastNonEmpty(journey)),
		parts: Array.filter(parts, part => DateTime.isLessThan(part.from, part.to)),
		start,
		ticks: pipe(
			steps,
			Array.map(step => step.at),
			Array.filter(at => !Array.contains(marked, DateTime.toEpochMillis(at)) && DateTime.isGreaterThan(at, start))
		)
	} satisfies DayLine
}

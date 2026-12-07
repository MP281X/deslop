import {Array, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {Glyph} from '#activities/contract.ts'
import type {Flight, Stop, TravelTime} from '#flights/contract.ts'
import {
	airportByOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	departureOf,
	endsOf,
	gateAt,
	isBooked,
	leaveByOf,
	postOf,
	titleOf,
	travellersLine,
	travelTo
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, divertedOf, landingDelayOf, spanLabel} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

const TRAIN_GLYPH = 'train.side.front.car'

// One thing the day waits for: its moment, the words the countdown to it is told with, and the line the day's list gives it.
export type DayStep = {
	at: DateTime.Utc
	// The top right of the countdown: the moment, or the gate or platform once posted.
	corner: string
	cornerWarn: boolean
	flight: Flight
	glyph: Glyph
	// The day's list draws a leg's departure as the leg, not the walk to it.
	listGlyph: Glyph
	listText: string
	problem: Option.Option<string>
	// Beside the countdown, a line or two of what to know on the way.
	side: string
	timeZone: string
	verb: string
}

// The day as one line: on the ground between legs, moving during them, with each airport or station named where the day reaches it.
type DayLine = {
	end: DateTime.Utc
	marks: readonly {at: DateTime.Utc; label: string}[]
	parts: readonly {from: DateTime.Utc; moving: boolean; to: DateTime.Utc}[]
	start: DateTime.Utc
	ticks: readonly DateTime.Utc[]
}

// The seats still booked, a train's told apart from the coaches they are saved after: "7 9A" and "7 9B" are coach 7, seats 9A and 9B.
function seatingOf(flight: Flight) {
	const parts = pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.flatMap(traveller => Option.toArray(traveller.seat)),
		Array.dedupe,
		Array.map(seat => (flight.mode === 'train' ? String.split(seat, ' ') : [seat]))
	)
	return {
		coaches: pipe(
			parts,
			Array.map(part => pipe(part, Array.dropRight(1), Array.join(' '))),
			Array.filter(String.isNonEmpty),
			Array.dedupe
		),
		seats: Array.flatMap(parts, part => Array.takeRight(part, 1))
	}
}

// Every seat on one line: a flight's "14C, 14D", a train's "7 · 9A 9B".
export function seatLine(flight: Flight) {
	if (flight.mode !== 'train') return travellersLine(flight, traveller => traveller.seat)
	const seating = seatingOf(flight)
	return pipe(
		[Array.join(seating.coaches, ', '), Array.join(seating.seats, ' ')],
		Array.filter(String.isNonEmpty),
		Array.join(' · '),
		Option.liftPredicate(String.isNonEmpty)
	)
}

function lines(parts: readonly string[]) {
	return pipe(parts, Array.filter(String.isNonEmpty), Array.join('\n'))
}

function joined(parts: readonly string[]) {
	return pipe(parts, Array.filter(String.isNonEmpty), Array.join(' · '))
}

// Every step of the day in order, as worded now; the first leg of the day starts from home.
export function dayStepsOf(journey: Journey, now: DateTime.Utc, travel: readonly TravelTime[]) {
	return Array.flatMap(journey, (flight, index) => {
		const next = Array.get(journey, index + 1)
		const train = flight.mode === 'train'
		const first = index === 0
		const title = titleOf(flight)
		const seating = seatingOf(flight)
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
		const base = {flight, timeZone: flight.from.timeZone}
		const late = Option.orElse(trouble, () =>
			Option.liftPredicate(
				`${title} departs ${clockIn(departs, flight.from.timeZone)}, ${delayOf(flight)} min late`,
				() => delayOf(flight) >= 5
			)
		)
		const leave = Option.map(
			Option.all({leave: leaveByOf(flight, travel), trip: travelTo(flight, travel)}),
			found =>
				({
					...base,
					at: found.leave,
					corner: clockIn(found.leave, flight.from.timeZone),
					cornerWarn: false,
					glyph: 'car.fill',
					listGlyph: 'car.fill',
					listText: `Leave · ${spanLabel(found.trip)} ${train ? 'to the station' : 'drive'}`,
					problem: late,
					side: train
						? lines([
								`${spanLabel(found.trip)} to`,
								String.replace(flight.from.name, / (?:International )?Airport$/u, '')
							])
						: `${spanLabel(found.trip)} to ${cityOf(flight.from)}`,
					verb: 'Leave in'
				}) satisfies DayStep
		)
		// A leg that leaves from somewhere other than where the one before it arrived is reached over the ground.
		const crossed = pipe(
			journey,
			Array.get(index - 1),
			Option.exists(before => !Option.exists(before.to.code, code => Option.contains(flight.from.code, code)))
		)
		// The day's first airport by its city, a station or the end of a transfer by its own name.
		const reached =
			first && !train ? cityOf(flight.from) : String.replace(flight.from.name, / (?:International )?Airport$/u, '')
		const airport = {
			...base,
			at: airportByOf(flight),
			corner: clockIn(airportByOf(flight), flight.from.timeZone),
			cornerWarn: false,
			glyph: 'car.fill',
			listGlyph: train ? 'figure.walk' : 'checkmark.shield.fill',
			listText: `At ${reached}`,
			problem: late,
			side: '',
			verb: `At ${reached} in`
		} satisfies DayStep
		const home = first
			? [...Option.toArray(leave), airport]
			: Option.toArray(Option.liftPredicate(airport, () => crossed))
		const boards = {
			...base,
			at: boardsAt(flight),
			corner: Option.getOrElse(where, () => clockIn(boardsAt(flight), flight.from.timeZone)),
			cornerWarn: Option.isSome(moved),
			glyph: 'door.left.hand.open',
			listGlyph: 'door.left.hand.open',
			listText: first ? joined(['Boards', seats]) : `${title} boards`,
			problem: Option.orElse(trouble, () => moved),
			side: first
				? lines([
						Option.match(where, {
							onNone: Function.constant('Gate —'),
							onSome: () => clockIn(boardsAt(flight), flight.from.timeZone)
						}),
						seats
					])
				: lines([Option.getOrElse(where, Function.constant('Gate —')), `to ${cityOf(flight.to)}`]),
			verb: first ? 'Boarding in' : `${title} boards in`
		} satisfies DayStep
		const flies = {
			...base,
			at: departs,
			corner: Option.getOrElse(where, () => clockIn(departs, flight.from.timeZone)),
			cornerWarn: false,
			glyph: 'figure.walk',
			listGlyph: 'airplane.departure',
			listText: `${title} to ${cityOf(flight.to)}`,
			problem: trouble,
			side: lines([clockIn(departs, flight.from.timeZone), seats]),
			verb: 'Departs in'
		} satisfies DayStep
		const rides = {
			...base,
			at: departs,
			corner: Option.getOrElse(where, () => clockIn(departs, flight.from.timeZone)),
			cornerWarn: Option.isSome(where),
			glyph: TRAIN_GLYPH,
			listGlyph: TRAIN_GLYPH,
			listText: joined([`${title} to ${cityOf(flight.to)}`, Option.getOrElse(where, Function.constant('')), seats]),
			problem: Option.firstSomeOf([
				trouble,
				moved,
				Option.liftPredicate(`${delayOf(flight)} min late`, () => delayOf(flight) >= 5),
				Option.map(where, found => `${found} posted`)
			]),
			side: lines([Option.getOrElse(coach, Function.constant('')), seats]),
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
			corner:
				flight.from.timeZone === flight.to.timeZone
					? clockIn(arrives, flight.to.timeZone)
					: `${clockIn(arrives, flight.to.timeZone)} ${cityOf(flight.to)}`,
			cornerWarn: train && landing >= 5,
			flight,
			glyph: train ? TRAIN_GLYPH : 'airplane',
			listGlyph: train ? TRAIN_GLYPH : 'airplane.arrival',
			listText: String.replace(flight.to.name, / (?:International )?Airport$/u, ''),
			problem: Option.firstSomeOf([
				trouble,
				change,
				Option.liftPredicate(`${landing} min late`, () => train && landing >= 5)
			]),
			side: Option.match(next, {
				onNone: () => (train ? lines([Option.getOrElse(coach, Function.constant('')), seats]) : seats),
				onSome: found => lines([titleOf(found), clockIn(departureOf(found), found.from.timeZone)])
			}),
			timeZone: flight.to.timeZone,
			verb: train ? `${String.replace(flight.to.name, / (?:International )?Airport$/u, '')} in` : 'Lands in'
		} satisfies DayStep
		return [...home, ...(train ? [rides] : [boards, flies]), arrival] satisfies DayStep[]
	})
}

// When the day's activity ends: a quarter of an hour after the last arrival.
export function dayEndOf(journey: Journey) {
	return DateTime.addDuration(arrivalOf(Array.lastNonEmpty(journey)), Duration.minutes(15))
}

// What the activity shows once every step passed: where the day ended and when.
export function dayDoneOf(journey: Journey) {
	const last = Array.lastNonEmpty(journey)
	const train = last.mode === 'train'
	return {
		big: cityOf(last.to),
		corner: `Ends ${clockIn(dayEndOf(journey), last.to.timeZone)}`,
		glyph: train ? TRAIN_GLYPH : 'airplane.arrival',
		side: clockIn(arrivalOf(last), last.to.timeZone),
		verb: train ? 'Arrived' : 'Landed'
	} satisfies {big: string; corner: string; glyph: Glyph; side: string; verb: string}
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
	const marks = Array.flatMap(journey, (flight, index) => {
		// A connection's airport is named once, where the day reaches it.
		const ends = endsOf(flight)
		const named = pipe(
			journey,
			Array.get(index - 1),
			Option.exists(before => endsOf(before).to === ends.from)
		)
		const stops = pipe(
			flight.live,
			Option.flatMap(live => live.stops),
			Option.getOrElse(() => Array.empty<Stop>())
		)
		return [
			...Option.toArray(Option.liftPredicate({at: departureOf(flight), label: ends.from}, () => !named)),
			...Array.map(stops, stop => ({at: stop.at, label: String.toUpperCase(String.slice(stop.name, 0, 2))})),
			{at: arrivalOf(flight), label: ends.to}
		]
	})
	const marked = Array.map(marks, mark => DateTime.toEpochMillis(mark.at))
	return {
		end: arrivalOf(Array.lastNonEmpty(journey)),
		marks,
		parts: Array.filter(parts, part => DateTime.isLessThan(part.from, part.to)),
		start,
		ticks: pipe(
			steps,
			Array.map(step => step.at),
			Array.filter(at => !Array.contains(marked, DateTime.toEpochMillis(at)) && DateTime.isGreaterThan(at, start))
		)
	} satisfies DayLine
}

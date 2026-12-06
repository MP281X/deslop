import {Array, Boolean, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {Glyph} from '#activities/contract.ts'
import type {Flight, Place, Stop, TravelTime} from '#flights/contract.ts'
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
		Array.map(seat =>
			Boolean.match(flight.mode === 'train', {onFalse: () => [seat], onTrue: () => String.split(seat, ' ')})
		)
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

function clock(at: DateTime.Utc, place: Place) {
	return clockIn(at, place.timeZone)
}

// "London Stansted" for London Stansted Airport.
function placeName(place: Place) {
	return String.replace(place.name, / (?:International )?Airport$/u, '')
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
				`${title} departs ${clock(departs, flight.from)}, ${delayOf(flight)} min late`,
				() => delayOf(flight) >= 5
			)
		)
		const leave = Option.map(
			Option.all({leave: leaveByOf(flight, travel), trip: travelTo(flight, travel)}),
			found =>
				({
					...base,
					at: found.leave,
					corner: clock(found.leave, flight.from),
					cornerWarn: false,
					glyph: 'car.fill',
					listGlyph: 'car.fill',
					listText: `Leave · ${spanLabel(found.trip)} ${Boolean.match(train, {
						onFalse: Function.constant('drive'),
						onTrue: Function.constant('to the station')
					})}`,
					problem: late,
					side: Boolean.match(train, {
						onFalse: () => `${spanLabel(found.trip)} to ${cityOf(flight.from)}`,
						onTrue: () => lines([`${spanLabel(found.trip)} to`, placeName(flight.from)])
					}),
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
		const reached = Boolean.match(first && !train, {
			onFalse: () => placeName(flight.from),
			onTrue: () => cityOf(flight.from)
		})
		const airport = {
			...base,
			at: airportByOf(flight),
			corner: clock(airportByOf(flight), flight.from),
			cornerWarn: false,
			glyph: 'car.fill',
			listGlyph: Boolean.match(train, {
				onFalse: Function.constant('checkmark.shield.fill'),
				onTrue: Function.constant('figure.walk')
			}),
			listText: `At ${reached}`,
			problem: late,
			side: '',
			verb: `At ${reached} in`
		} satisfies DayStep
		const home = Boolean.match(first, {
			onFalse: () => Option.toArray(Option.liftPredicate(airport, () => crossed)),
			onTrue: () => [...Option.toArray(leave), airport]
		})
		const boards = {
			...base,
			at: boardsAt(flight),
			corner: Option.getOrElse(where, () => clock(boardsAt(flight), flight.from)),
			cornerWarn: Option.isSome(moved),
			glyph: 'door.left.hand.open',
			listGlyph: 'door.left.hand.open',
			listText: Boolean.match(first, {onFalse: () => `${title} boards`, onTrue: () => joined(['Boards', seats])}),
			problem: Option.orElse(trouble, () => moved),
			side: Boolean.match(first, {
				onFalse: () => lines([Option.getOrElse(where, Function.constant('Gate —')), `to ${cityOf(flight.to)}`]),
				onTrue: () =>
					lines([
						Option.match(where, {
							onNone: Function.constant('Gate —'),
							onSome: () => clock(boardsAt(flight), flight.from)
						}),
						seats
					])
			}),
			verb: Boolean.match(first, {onFalse: () => `${title} boards in`, onTrue: Function.constant('Boarding in')})
		} satisfies DayStep
		const flies = {
			...base,
			at: departs,
			corner: Option.getOrElse(where, () => clock(departs, flight.from)),
			cornerWarn: false,
			glyph: 'figure.walk',
			listGlyph: 'airplane.departure',
			listText: `${title} to ${cityOf(flight.to)}`,
			problem: trouble,
			side: lines([clock(departs, flight.from), seats]),
			verb: 'Departs in'
		} satisfies DayStep
		const rides = {
			...base,
			at: departs,
			corner: Option.getOrElse(where, () => clock(departs, flight.from)),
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
				pipe(
					pair.time.now,
					Duration.isLessThanOrEqualTo(Duration.zero),
					Boolean.match({
						onFalse: () => `${spanLabel(pair.time.now)} to change`,
						onTrue: () => `${titleOf(pair.found)} may leave before ${title} lands`
					})
				)
			)
		)
		const arrival = {
			at: arrives,
			corner: Boolean.match(flight.from.timeZone !== flight.to.timeZone, {
				onFalse: () => clock(arrives, flight.to),
				onTrue: () => `${clock(arrives, flight.to)} ${cityOf(flight.to)}`
			}),
			cornerWarn: train && landing >= 5,
			flight,
			glyph: Boolean.match(train, {onFalse: Function.constant('airplane'), onTrue: Function.constant(TRAIN_GLYPH)}),
			listGlyph: Boolean.match(train, {
				onFalse: Function.constant('airplane.arrival'),
				onTrue: Function.constant(TRAIN_GLYPH)
			}),
			listText: placeName(flight.to),
			problem: Option.firstSomeOf([
				trouble,
				change,
				Option.liftPredicate(`${landing} min late`, () => train && landing >= 5)
			]),
			side: Option.match(next, {
				onNone: () =>
					Boolean.match(train, {
						onFalse: () => seats,
						onTrue: () => lines([Option.getOrElse(coach, Function.constant('')), seats])
					}),
				onSome: found => lines([titleOf(found), clock(departureOf(found), found.from)])
			}),
			timeZone: flight.to.timeZone,
			verb: Boolean.match(train, {onFalse: Function.constant('Lands in'), onTrue: () => `${placeName(flight.to)} in`})
		} satisfies DayStep
		return [
			...home,
			...Boolean.match(train, {onFalse: () => [boards, flies], onTrue: () => [rides]}),
			arrival
		] satisfies DayStep[]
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
		corner: `Ends ${clock(dayEndOf(journey), last.to)}`,
		glyph: Boolean.match(train, {
			onFalse: Function.constant('airplane.arrival'),
			onTrue: Function.constant(TRAIN_GLYPH)
		}),
		side: clock(arrivalOf(last), last.to),
		verb: Boolean.match(train, {onFalse: Function.constant('Landed'), onTrue: Function.constant('Arrived')})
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
		const stops = Option.match(flight.live, {onNone: () => Array.empty<Stop>(), onSome: live => live.stops ?? []})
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

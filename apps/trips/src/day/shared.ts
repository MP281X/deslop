import {Number, Array, DateTime, Duration, Function, Option, String, Struct, pipe} from 'effect'

import {STATUS, clockIn, spanOf} from '@deslop/components/format'
import {updatedAt} from '@deslop/components/verdict'

import type {Glyph} from '#activities/contract.ts'
import type {Flight, Mode} from '#flights/contract.ts'
import {
	arrivalClockOf,
	reported,
	arrivalOf,
	line,
	cancelledOf,
	departureOf,
	endsOf,
	gateAt,
	postOf,
	titleOf
} from '#flights/shared.ts'
import {bookedPlaces, boardingPost, stationChange} from '#itinerary/shared.ts'
import {boardsAt, changeOf, delayOf, divertedOf, landingDelayOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

// Each mode's symbol, the same on the Live Activity, the list and the web.
export const MODE_GLYPHS = {bus: 'bus', flight: 'airplane', train: 'train.side.front.car'} satisfies Record<Mode, Glyph>

// One thing the day waits for: its moment, its leg, and the words the countdown to it is told with.
export type DayStep = {
	at: DateTime.Utc
	compact: Option.Option<string>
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
		const next = Array.get(journey, Number.increment(index))
		const train = flight.mode === 'train'
		const title = titleOf(flight)
		const seating = bookedPlaces(flight)

		const posts = postOf(flight)
		const gate = gateAt(flight, now)
		const where = Option.map(gate.current, found => `${posts} ${found}`)
		const moved = Option.flatMap(gate.current, current =>
			Option.map(gate.previous, before => `${posts} ${before} → ${current}`)
		)
		// What went wrong with the leg, which every step of it tells before anything else.
		const trouble = Option.firstSomeOf([
			Option.liftPredicate(`${title} is cancelled`, () => cancelledOf(flight)),
			Option.liftPredicate(`${title} is diverted`, () => divertedOf(flight))
		])
		if (Option.isSome(trouble)) {
			return Array.make<[DayStep]>({
				at: arrivalOf(flight),
				compact: Option.none(),
				detail: '',
				detailWarn: false,
				glyph: 'exclamationmark.triangle.fill',
				leg: index,
				next: '',
				problem: trouble,
				verb: ''
			})
		}
		const departs = departureOf(flight)
		const arrives = arrivalOf(flight)
		const placed = joined([Option.getOrElse(where, Function.constant('')), seating.text])
		const connection = Option.match(next, {
			onNone: Function.constant(''),
			onSome: found => {
				if (cancelledOf(found)) return `${titleOf(found)} cancelled`
				const change = changeOf(flight, found)
				return line([
					Option.some(`${titleOf(found)} ${clockIn(departureOf(found), found.from.timeZone)}`),
					boardingPost(found, now),
					pipe(
						change,
						Option.filter(gap => Duration.isPositive(gap.now)),
						Option.map(gap => spanOf(gap.now))
					),
					stationChange(flight, found)
				])
			}
		})
		const change = Option.flatMap(next, found => {
			if (cancelledOf(found)) return Option.some('Connection cancelled')
			return pipe(
				changeOf(flight, found),
				Option.filter(Struct.get('tight')),
				Option.map(time => (Duration.isPositive(time.now) ? `${spanOf(time.now)} to change` : 'Connection at risk'))
			)
		})
		const departure = {
			at: departs,
			compact: pipe(
				gate.current,
				Option.filter(() => train && Option.isSome(moved)),
				Option.map(post => `P${post}`)
			),
			detail: placed,
			detailWarn: Option.isSome(moved),
			glyph: flight.mode === 'flight' ? 'figure.walk' : MODE_GLYPHS[flight.mode],
			leg: index,
			next: connection,
			problem: Option.firstSomeOf([
				moved,
				change,
				Option.liftPredicate(`${spanOf(Duration.minutes(delayOf(flight)))} late`, () => delayOf(flight) >= 5)
			]),
			verb: 'Departs in'
		} satisfies DayStep
		const arrival = {
			at: arrives,
			compact: Option.none(),
			detail: seating.text,
			detailWarn: false,
			glyph: MODE_GLYPHS[flight.mode],
			leg: index,
			next: connection,
			problem: Option.firstSomeOf([
				change,
				Option.liftPredicate(
					`${spanOf(Duration.minutes(landingDelayOf(flight)))} late`,
					() => landingDelayOf(flight) >= 5
				)
			]),
			verb: flight.mode === 'flight' ? 'Lands in' : 'Arrives in'
		} satisfies DayStep
		const boarding = {
			...departure,
			at: boardsAt(flight),
			detail: joined([Option.getOrElse(where, () => `${posts} —`), seating.text]),
			glyph: 'door.left.hand.open',
			verb: 'Boarding in'
		} satisfies DayStep
		return [
			...(flight.mode === 'flight' && Option.isSome(flight.boardingAt) ? [boarding] : []),
			departure,
			arrival
		] satisfies DayStep[]
	})
}

function serviceStatus(flight: Flight, now: DateTime.Utc) {
	if (Option.isSome(reported(flight, now))) return STATUS.live
	return Option.match(flight.live, {
		onNone: Function.constant('Scheduled'),
		onSome: report => updatedAt(clockIn(report.checkedAt, flight.from.timeZone))
	})
}

// Each leg as the Dynamic Island draws it beside the camera.
export function dayLegsOf(journey: Journey, now: DateTime.Utc) {
	return Array.map(journey, (flight, index) => ({
		arrives: arrivalClockOf(flight),
		arrivesAt: Option.some(arrivalOf(flight)),
		departs: clockIn(departureOf(flight), flight.from.timeZone),
		departsAt: Option.some(departureOf(flight)),
		...endsOf(flight),
		glyph: MODE_GLYPHS[flight.mode],
		// The wait at the stop this leg leaves from, as the line shows it while it lasts.
		layover: pipe(
			Array.get(journey, Number.decrement(index)),
			Option.filter(() => index > 0),
			Option.flatMap(feeder => changeOf(feeder, flight)),
			Option.map(Struct.get('now')),
			Option.filter(Duration.isPositive),
			Option.map(spanOf)
		),
		position: Option.some(`${Number.increment(index)}/${journey.length}`),
		seat: Option.liftPredicate(bookedPlaces(flight).text, String.isNonEmpty),
		status: Option.some(serviceStatus(flight, now)),
		title: titleOf(flight)
	}))
}

// When the day's activity ends: a quarter of an hour after the last arrival.
export function dayEndOf(journey: Journey) {
	return DateTime.addDuration(arrivalOf(Array.lastNonEmpty(journey)), Duration.minutes(15))
}

// What the activity shows once every step passed: how the day ended; the arrival's clock already stands beside its code.
export function dayDoneOf(journey: Journey) {
	const last = Array.lastNonEmpty(journey)
	if (cancelledOf(last) || divertedOf(last)) {
		return {glyph: 'exclamationmark.triangle.fill' as const, verb: cancelledOf(last) ? STATUS.cancelled : 'Diverted'}
	}
	const finished = last.mode === 'flight' ? 'Landed' : 'Arrived'
	const confirmed = Option.exists(last.live, live => live.state === 'arrived' || live.state === 'landed')
	return {
		glyph: last.mode === 'flight' ? 'airplane.arrival' : MODE_GLYPHS[last.mode],
		verb: confirmed ? finished : 'Scheduled arrival'
	} satisfies {glyph: Glyph; verb: string}
}

export function dayLineOf(journey: Journey, steps: readonly DayStep[]) {
	const start = pipe(
		Array.head(steps),
		Option.map(Struct.get('at')),
		Option.getOrElse(() => departureOf(Array.headNonEmpty(journey)))
	)
	const parts = Array.flatMap(journey, (flight, index) => [
		{
			from: pipe(journey, Array.get(Number.decrement(index)), Option.match({onNone: () => start, onSome: arrivalOf})),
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
			Array.map(Struct.get('at')),
			Array.filter(at => !Array.contains(marked, DateTime.toEpochMillis(at)) && DateTime.isGreaterThan(at, start))
		)
	} satisfies DayLine
}

import type {Record} from 'effect'
import {Array, Boolean, DateTime, Duration, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import {Tone} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import {nextRide} from '#itinerary/screen.ts'
import type {Itinerary, TripDay} from '#itinerary/screen.ts'
import type {ChangeState, Leg} from '#itinerary/shared.ts'
import {CHECK_DEPARTURE, paceOf} from '#journey/shared.ts'
import type {Ride} from '#rides/contract.ts'
import {PLACE_WORDS, cityOf, daysBetween, labelled, samePlace} from '#rides/shared.ts'

const ERROR: Tone = 'error'
const WARNING: Tone = 'warning'
const ANY_SEAT = 'Any seat'
const CHANGE_TONES = {broken: Option.some(ERROR), fine: Option.none(), tight: Option.some(WARNING)} satisfies Record<
	ChangeState,
	Option.Option<Tone>
>

// One service on one day, which two bookings share.
function serviceOf(leg: Leg) {
	return `${leg.number} ${DateTime.toEpochMillis(leg.departsAt)}`
}

// What Trips says with no train yet and in a ticket's place when it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.'
} as const

// What stands in the line's place when there is none: nothing travelled, nothing ahead, or nothing at all.
export function noLines(past: {readonly any: boolean; readonly shown: boolean}) {
	if (past.shown) return {cause: 'Trips go here once they are over.', title: noneOf('past trips')}
	return {...TRIPS_WORDS.noTrips, ...(past.any && {title: noneOf('trips ahead')})}
}

export const TRIPS_SYMBOL = 'tram.fill'

// One leg as it is said: where to stand, when it was booked if it runs late, and where to sit.
function legCard(day: TripDay, leg: Leg, index: number) {
	const ride = day.journey[index] ?? Array.headNonEmpty(day.journey)
	// Where it is boarded: the platform, gate or bay that holds now, or the one last seen and when, dimmed, once nobody can say it still holds.
	const post = pipe(
		leg.gate,
		Option.map(gate => ({
			label: gate.label,
			seenAt: Option.none<string>(),
			// A train that drops the stop still leaves from here, so only a move is marked.
			tone: Option.as(gate.previous, WARNING),
			value: gate.value
		})),
		Option.orElse(() =>
			Option.map(leg.seen, seen => ({
				label: seen.label,
				seenAt: Option.some(seen.at),
				tone: Option.none<Tone>(),
				value: seen.value
			}))
		)
	)
	const failed = Option.liftPredicate(leg.state.text, () => leg.state.state === 'error')
	const flying = leg.mode === 'flight'
	// Regional trains sell no seats: with none on the ticket, any will do. On any other train a missing seat is only one Trips could not read.
	const anySeat =
		leg.mode === 'train' &&
		Array.contains(['R', 'RE', 'REG', 'RV'], ride.airlineCode) &&
		Option.isNone(leg.coach) &&
		Option.isNone(leg.seat)
	const facts = Array.getSomes([
		Option.liftPredicate(ANY_SEAT, () => anySeat),
		Option.map(leg.boarding, at => `Boards ${at}`),
		pipe(
			ride.live,
			Option.flatMap(Struct.get('departureTerminal')),
			Option.filter(() => flying && !leg.past),
			Option.map(terminal => `Terminal ${terminal}`)
		),
		pipe(
			ride.reservation.boardingGroup,
			Option.filter(() => flying && !leg.past),
			Option.map(group => `Group ${group}`)
		)
	])
	const places = [...Option.toArray(Option.map(leg.coach, PLACE_WORDS.coach)), ...facts]
	// Only a late clock asks for a look; an early one just reads.
	const departsWas = Option.filter(leg.departsWas, () => DateTime.isGreaterThan(leg.departsAt, ride.departs))
	const arrivesWas = Option.filter(leg.arrivesWas, () => DateTime.isGreaterThan(leg.arrivesAt, ride.arrives))
	return {
		anySeat,
		arrivesWas,
		departsWas,
		// It will not run, or not all the way.
		failed,
		// The leg in one sentence for VoiceOver and the screen reader, with what its colours say.
		label: Array.join(
			[
				leg.number,
				...Option.toArray(failed),
				...Option.toArray(
					Option.map(post, found =>
						Option.match(found.seenAt, {
							onNone: () => `${found.label} ${found.value}${Option.isSome(found.tone) ? ' changed' : ''}`,
							onSome: at => `${found.label} ${found.value} at ${at}`
						})
					)
				),
				`${leg.from}, ${leg.departs}${Option.isSome(departsWas) ? ' late' : ''}`,
				`${leg.to}, ${leg.arrives}${Option.isSome(arrivesWas) ? ' late' : ''}`,
				...places,
				...Option.toArray(Option.map(leg.seat, found => `Seat ${found}`))
			],
			', '
		),
		post
	}
}

// What a line of the page says, in the colour of what needs a look.
type Said = {readonly text: string; readonly tone: Option.Option<Tone>}

// A ride further off than this counts down in days, not in minutes.
const COUNTED = Duration.hours(12)

// The time left, as large as the page has it, and what a screen reader says of it: to leave, then, on board, to arrive.
function timeLeft(leg: Leg, ride: Ride, now: DateTime.Utc) {
	if (leg.state.state === 'error') {
		return {spoken: leg.state.text, text: leg.state.text, tone: Option.some(ERROR)}
	}
	const tone = Option.some<Tone>(paceOf(ride, now))
	if (leg.still) return {spoken: CHECK_DEPARTURE, text: CHECK_DEPARTURE, tone}
	if (DateTime.isGreaterThanOrEqualTo(now, leg.departsAt)) {
		const span = spanOf(DateTime.distance(now, leg.arrivesAt))
		return {spoken: `${span} to arrive`, text: span, tone}
	}
	const left = DateTime.distance(now, leg.departsAt)
	const near = Duration.isLessThanOrEqualTo(left, COUNTED)
	const days = daysBetween(now, ride.from.timeZone, leg.departsAt, ride.from.timeZone)
	if (!near && days === 1) return {spoken: 'Tomorrow', text: 'Tomorrow', tone: Option.none<Tone>()}
	const span = near || days === 0 ? spanOf(left) : countOf(days, 'day', 'days')
	return {spoken: `${span} to leave`, text: span, tone: near ? tone : Option.none<Tone>()}
}

// One ride of a day's line, with all it says when it stands open.
function lineRide(
	day: TripDay,
	leg: Leg,
	index: number,
	options: {readonly now: DateTime.Utc; readonly past: boolean; readonly twin: boolean}
) {
	const card = legCard(day, leg, index)
	const ride = day.journey[index] ?? Array.headNonEmpty(day.journey)
	const over = leg.past || !day.coming
	const runs = !over && Option.isNone(card.failed)
	const aboard = runs && !leg.still && DateTime.isGreaterThanOrEqualTo(options.now, leg.departsAt)
	const soon = pipe(options.now, DateTime.distance(leg.departsAt), Duration.isLessThanOrEqualTo(COUNTED))
	// Where to stand, until it leaves.
	const post = Option.filter(card.post, () => !over && !aboard)
	const stand = Option.map(post, found =>
		Array.join([leg.post, found.value, ...Option.toArray(Option.map(found.seenAt, at => `at ${at}`))], ' ')
	)
	const boards = Option.filter(leg.boarding, () => runs && !aboard)
	const seat = Option.orElse(leg.seat, () => Option.liftPredicate('Any', () => card.anySeat))
	const change = Option.filter(leg.onward, () => !over)
	const before = Array.get(day.journey, Number.decrement(index))
	const departs = DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: ride.from.timeZone})
	return {
		aboard,
		// Heads its menu, for a counter or a call.
		booking: labelled('Booking', ride.reservation.confirmation),
		// The time there is to change onto the next ride.
		change: Option.map(change, found => ({text: found.text, tone: CHANGE_TONES[found.state]}) satisfies Said),
		// Today's coming ones say so by their time left.
		date: Option.liftPredicate(
			inZone(departs, 'weekday'),
			() => options.past || daysBetween(options.now, ride.from.timeZone, leg.departsAt, ride.from.timeZone) !== 0
		),
		// The ride before it ends at another station, however each booking writes the name.
		elsewhere: Option.exists(before, found => found.to.name !== ride.from.name && !samePlace(found.to, ride.from)),
		facts: Array.getSomes([
			pipe(
				post,
				Option.map(found => ({
					label: Array.join([leg.post, ...Option.toArray(Option.map(found.seenAt, at => `at ${at}`))], ' '),
					quiet: Option.isSome(found.seenAt),
					tone: found.tone,
					value: found.value
				})),
				// Not posted yet: its place is kept, so nothing moves when it is.
				Option.orElse(() =>
					Option.liftPredicate({label: leg.post, quiet: true, tone: Option.none<Tone>(), value: '–'}, () =>
						Boolean.every([runs, !aboard, soon, leg.mode !== 'bus'])
					)
				)
			),
			Option.map(boards, value => ({label: 'Boards', quiet: false, tone: Option.none<Tone>(), value})),
			Option.map(leg.coach, value => ({label: 'Coach', quiet: false, tone: Option.none<Tone>(), value})),
			Option.map(seat, value => ({label: 'Seat', quiet: false, tone: Option.none<Tone>(), value}))
		]),
		failed: card.failed,
		from: {name: leg.from, time: leg.departs, was: card.departsWas},
		id: leg.id,
		label: Array.join([card.label, ...Option.toArray(Option.map(change, Struct.get('text')))], ', '),
		left: Option.liftPredicate(timeLeft(leg, ride, options.now), () => !over || Option.isSome(card.failed)),
		// What a closed ride says under its number: that it will not run, or where to stand, and the seat that tells two bookings of one service apart.
		note: pipe(
			card.failed,
			Option.map(text => ({text, tone: Option.some(ERROR)}) satisfies Said),
			Option.orElse(() => Option.liftPredicate({text: CHECK_DEPARTURE, tone: Option.some(WARNING)}, () => leg.still)),
			Option.orElse(() =>
				pipe(
					Array.getSomes([stand, Option.filter(labelled('Seat', leg.seat), () => options.twin)]),
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(
						parts => ({text: Array.join(parts, ', '), tone: Option.flatMap(post, Struct.get('tone'))}) satisfies Said
					)
				)
			)
		),
		number: leg.number,
		over,
		// Where to sit, under its code.
		place: pipe(
			Array.getSomes([Option.map(leg.coach, PLACE_WORDS.coach), labelled('Seat', leg.seat)]),
			Array.appendAll(card.anySeat ? [ANY_SEAT] : []),
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
			Option.map(Array.join(', '))
		),
		// Where to stand, also that it moved, and when it boards, in words.
		stand: Array.getSomes([
			Option.map(stand, text => {
				const tone = Option.flatMap(post, Struct.get('tone'))
				return {text: Option.isSome(tone) ? `${text} changed` : text, tone} satisfies Said
			}),
			Option.map(labelled('Boards', boards), text => ({text, tone: Option.none<Tone>()}) satisfies Said)
		]),
		// What a search also finds it by.
		terms: Array.join([cityOf(ride.from), cityOf(ride.to), ...Option.toArray(ride.reservation.confirmation)], ' '),
		to: {name: leg.to, time: leg.arrives, was: card.arrivesWas}
	}
}

// The travel days as the page draws them, each a line of its own: the ones to come, soonest first, or the ones travelled, newest first.
export function tripLines(board: Itinerary, now: DateTime.Utc, options: {readonly past: boolean}) {
	const days = options.past ? board.behind : board.ahead
	const services = Array.flatMap(days, day => Array.map(day.legs, serviceOf))
	const lines = Array.map(days, day => {
		const rides = Array.map(day.legs, (leg, index) =>
			lineRide(day, leg, index, {
				...options,
				now,
				twin: Array.countBy(services, service => service === serviceOf(leg)) > 1
			})
		)
		return {date: Array.headNonEmpty(rides).date, id: day.id, rides}
	})
	// Two bookings of one day say it once.
	return Array.map(lines, (line, index) => {
		const before = pipe(lines, Array.get(Number.decrement(index)), Option.flatMap(Struct.get('date')))
		return {...line, date: Option.filter(line.date, date => !Option.contains(before, date))}
	})
}

// What a chat is answered with: the ride the page opens and its day's, after those that will not run and it leaves in place of. None once every ride is travelled.
export function nextRides(board: Itinerary, now: DateTime.Utc) {
	const next = nextRide(board)
	const lines = tripLines(board, now, {past: false})
	return Array.findFirst(lines, (line, at) =>
		pipe(
			line.rides,
			Array.findFirst(ride => Option.contains(next, ride.id)),
			Option.flatMap(ride => Option.map(ride.left, left => ({left, ride}))),
			Option.map(found => ({
				...found,
				rides: pipe(
					lines,
					Array.take(at),
					Array.flatMap(Struct.get('rides')),
					Array.filter(ride => Option.isSome(ride.failed)),
					Array.appendAll(line.rides)
				)
			}))
		)
	)
}

export type TripLine = ReturnType<typeof tripLines>[number]
export type LineRide = TripLine['rides'][number]

// A word, or a tone, that the iPhone's Swift views may be sent without.
export const Told = Schema.OptionFromOptionalKey(Schema.String)
export const Ink = Schema.OptionFromOptionalKey(Tone)

// How a ride is boarded: its codes, or what opens its ticket where none can be read off it.
export function boarding(ride: Pick<LineRide, 'id'>, screen: TripsScreen) {
	const codes = screen.codes(ride.id, screen.preview.codes)
	return {
		codes: Option.getOrElse(codes, Array.empty<string>),
		opens: pipe(
			screen.actions,
			Array.findFirst(action => String.startsWith(action.id, `${ride.id}:ticket:`)),
			Option.filter(() => Option.exists(codes, Array.isReadonlyArrayEmpty)),
			Option.map(Struct.pick(['id', 'label']))
		),
		reading: Option.isNone(codes)
	}
}

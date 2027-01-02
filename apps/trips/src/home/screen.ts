import {Array, Boolean, DateTime, Duration, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import {Tone} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import {atTick} from '#itinerary/screen.ts'
import type {Itinerary, TripDay} from '#itinerary/screen.ts'
import type {Leg} from '#itinerary/shared.ts'
import {CHECK_ARRIVAL, CHECK_DEPARTURE} from '#journey/shared.ts'
import {PLACE_WORDS, afterArrival, daysBetween, labelled, samePlace} from '#rides/shared.ts'

const ERROR: Tone = 'error'
const WARNING: Tone = 'warning'
const ANY_SEAT = 'Any seat'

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
function legCard(leg: Leg) {
	// Where it is boarded: the platform, gate or bay that holds now, or the one last seen and when, dimmed, once nobody can say it still holds.
	const post = pipe(
		leg.gate,
		Option.map(gate => ({
			seenAt: Option.none<string>(),
			// A train that drops the stop still leaves from here, so only a move is marked.
			tone: Option.as(gate.previous, WARNING),
			value: gate.value
		})),
		Option.orElse(() =>
			Option.map(leg.seen, seen => ({seenAt: Option.some(seen.at), tone: Option.none<Tone>(), value: seen.value}))
		)
	)
	const flying = leg.mode === 'flight'
	// Regional trains sell no seats: with none on the ticket, any will do. On any other train a missing seat is only one Trips could not read.
	const anySeat =
		leg.mode === 'train' &&
		Array.contains(['R', 'RE', 'REG', 'RV'], leg.ride.airlineCode) &&
		Option.isNone(leg.coach) &&
		Option.isNone(leg.seat)
	const facts = Array.getSomes([
		Option.liftPredicate(ANY_SEAT, () => anySeat),
		Option.map(leg.boarding, at => `Boards ${at}`),
		pipe(
			leg.ride.live,
			Option.flatMap(Struct.get('departureTerminal')),
			Option.filter(() => flying && !leg.past),
			Option.map(terminal => `Terminal ${terminal}`)
		),
		pipe(
			leg.ride.reservation.boardingGroup,
			Option.filter(() => flying && !leg.past),
			Option.map(group => `Group ${group}`)
		)
	])
	const places = [...Option.toArray(Option.map(leg.coach, PLACE_WORDS.coach)), ...facts]
	return {
		anySeat,
		// The leg in one sentence for VoiceOver and the screen reader, with what its colours say.
		label: Array.join(
			[
				leg.number,
				...Option.toArray(leg.failed),
				...Option.toArray(
					Option.map(post, found =>
						Option.match(found.seenAt, {
							onNone: () => `${leg.post} ${found.value}${Option.isSome(found.tone) ? ' changed' : ''}`,
							onSome: at => `${leg.post} ${found.value} at ${at}`
						})
					)
				),
				`${leg.from}, ${leg.departs}${Option.isSome(leg.departsWas) ? ' late' : ''}`,
				`${leg.to}, ${leg.arrives}${Option.isSome(leg.arrivesWas) ? ' late' : ''}`,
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
function timeLeft(leg: Leg, now: DateTime.Utc, options: {readonly connects: boolean}) {
	const tone = Option.some<Tone>(leg.pace)
	if (leg.still) return {spoken: CHECK_DEPARTURE, text: CHECK_DEPARTURE, tone}
	if (leg.arriving) return {spoken: CHECK_ARRIVAL, text: CHECK_ARRIVAL, tone}
	if (leg.phase === 'airborne' || leg.phase === 'taxiing') {
		const span = spanOf(DateTime.distance(now, leg.arrivesAt))
		return {spoken: `${span} to arrive`, text: span, tone}
	}
	const left = DateTime.distance(now, leg.departsAt)
	if (Duration.isLessThanOrEqualTo(left, COUNTED)) {
		const span = spanOf(left)
		return {spoken: `${span} to leave`, text: span, tone}
	}
	const days = daysBetween(now, leg.ride.from.timeZone, leg.departsAt, leg.ride.from.timeZone)
	if (days === 1) return {spoken: 'Tomorrow', text: 'Tomorrow', tone: Option.none<Tone>()}
	if (days > 1 && options.connects) {
		// Under the minutes there are to change, the days until then would read as the wait: it names its day.
		const day = inZone(DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: leg.ride.from.timeZone}), 'weekday')
		return {spoken: day, text: day, tone: Option.none<Tone>()}
	}
	const span = days === 0 ? spanOf(left) : countOf(days, 'day', 'days')
	return {spoken: `${span} to leave`, text: span, tone: Option.none<Tone>()}
}

// What an open ride says that is so and stays so.
function plain(label: string) {
	return (value: string) => ({label, quiet: false, seenAt: Option.none<string>(), tone: Option.none<Tone>(), value})
}

// One ride of a day's line, with all it says when it stands open.
function lineRide(
	day: TripDay,
	leg: Leg,
	index: number,
	options: {readonly now: DateTime.Utc; readonly past: boolean; readonly twin: boolean}
) {
	const card = legCard(leg)
	const over = leg.past || afterArrival(leg.ride, options.now)
	const runs = !over && Option.isNone(leg.failed)
	const aboard = runs && (leg.phase === 'airborne' || leg.phase === 'taxiing')
	const soon = pipe(options.now, DateTime.distance(leg.departsAt), Duration.isLessThanOrEqualTo(COUNTED))
	// Where to stand, until it leaves.
	const post = Option.filter(card.post, () => !over && !aboard)
	const boards = Option.filter(leg.boarding, () => runs && !aboard)
	const seat = Option.orElse(leg.seat, () => Option.liftPredicate('Any', () => card.anySeat))
	const change: Option.Option<Said> = pipe(
		leg.onward,
		Option.filter(onward => !over || (!onward.past && onward.elsewhere)),
		Option.map(onward => ({text: onward.text, tone: onward.tone}))
	)
	const ahead = pipe(
		leg.onward,
		Option.filter(onward => runs && (aboard || onward.status !== 'ok')),
		Option.map(onward => ({
			length: {text: onward.shortText, tone: onward.tone} satisfies Said,
			next: onward.next.number,
			post: pipe(
				onward.next.gate,
				Option.map(gate => ({
					label: onward.next.post,
					quiet: false,
					seenAt: Option.none<string>(),
					tone: Option.as(gate.previous, WARNING),
					value: gate.value
				})),
				Option.orElse(() =>
					Option.map(onward.next.seen, seen => ({
						label: onward.next.post,
						quiet: true,
						seenAt: Option.some(seen.at),
						tone: Option.none<Tone>(),
						value: seen.value
					}))
				)
			),
			station: onward.elsewhere ? `${onward.station} → ${onward.toStation}` : onward.station
		}))
	)
	// Plain change summary for chat cards: length and next platform once known.
	const changeCard: Option.Option<Said> = pipe(
		leg.onward,
		Option.filter(onward => !over || !onward.past),
		Option.map(onward => {
			const nextPost = pipe(
				onward.next.gate,
				Option.map(gate => `${onward.next.post} ${gate.value}`),
				Option.orElse(() => Option.map(onward.next.seen, seen => `${onward.next.post} ${seen.value}`))
			)
			return {
				text: Array.join(Array.getSomes([Option.some(onward.shortText), nextPost, Option.some(onward.station)]), ' · '),
				tone: onward.tone
			}
		})
	)
	const before = Array.get(day.journey, Number.decrement(index))
	const departs = DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: leg.ride.from.timeZone})
	return {
		aboard,
		// The coming change shown on the open ride while aboard (or when tight/broken), length and next platform first.
		ahead,
		// Heads its menu, for a counter or a call.
		booking: labelled('Booking', leg.ride.reservation.confirmation),
		// The time there is to change onto the next ride.
		change,
		changeCard,
		// Today's coming ones say so by their time left.
		date: Option.liftPredicate(
			inZone(departs, 'weekday'),
			() =>
				options.past || daysBetween(options.now, leg.ride.from.timeZone, leg.departsAt, leg.ride.from.timeZone) !== 0
		),
		// The ride before it ends at another station, however each booking writes the name.
		elsewhere: Option.exists(
			before,
			found => found.to.name !== leg.ride.from.name && !samePlace(found.to, leg.ride.from)
		),
		facts: Array.getSomes([
			pipe(
				post,
				Option.map(found => ({
					label: leg.post,
					quiet: Option.isSome(found.seenAt),
					seenAt: found.seenAt,
					tone: found.tone,
					value: found.value
				})),
				// Not posted yet: its place is kept, so nothing moves when it is.
				Option.orElse(() =>
					Option.liftPredicate({...plain(leg.post)('–'), quiet: true}, () =>
						Boolean.every([runs, !aboard, soon, leg.mode !== 'bus'])
					)
				)
			),
			Option.map(boards, plain('Boards')),
			Option.map(leg.coach, plain('Coach')),
			Option.map(seat, plain('Seat'))
		]),
		failed: leg.failed,
		from: {name: leg.from, time: leg.departs, was: leg.departsWas},
		id: leg.id,
		label: Array.join(
			[
				card.label,
				...Option.toArray(Option.map(change, Struct.get('text'))),
				...Option.toArray(Option.liftPredicate(CHECK_DEPARTURE, () => leg.still)),
				...Option.toArray(Option.liftPredicate(CHECK_ARRIVAL, () => leg.arriving))
			],
			', '
		),
		// That it will not run stands in its place.
		left: pipe(
			leg.failed,
			Option.map(text => ({spoken: text, text, tone: Option.some(ERROR)})),
			Option.orElse(() => Option.liftPredicate(timeLeft(leg, options.now, {connects: index > 0}), () => !over))
		),
		// What a closed ride says under its number: that it will not run, or where to stand, and the seat that tells two bookings of one service apart.
		note: pipe(
			leg.failed,
			Option.map(text => ({text, tone: Option.some(ERROR)}) satisfies Said),
			Option.orElse(() => Option.liftPredicate({text: CHECK_DEPARTURE, tone: Option.some(WARNING)}, () => leg.still)),
			Option.orElse(() => Option.liftPredicate({text: CHECK_ARRIVAL, tone: Option.some(WARNING)}, () => leg.arriving)),
			Option.orElse(() =>
				pipe(
					Array.getSomes([
						Option.map(post, found => `${leg.post} ${found.value}`),
						Option.filter(labelled('Seat', leg.seat), () => options.twin),
						// Last, so nothing moves once an answer says it holds now.
						pipe(
							post,
							Option.flatMap(Struct.get('seenAt')),
							Option.map(at => `seen ${at}`)
						)
					]),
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
		to: {name: leg.to, time: leg.arrives, was: leg.arrivesWas}
	}
}

// The travel days as the page draws them, each a line of its own: the ones to come, soonest first, or the ones travelled, newest first.
export const tripLines = atTick((board: Itinerary, now, options: {readonly past: boolean}) => {
	const days = options.past ? board.behind : board.ahead
	const services = pipe(days, Array.flatMap(Struct.get('legs')), Array.groupBy(serviceOf))
	const lines = Array.map(days, day => {
		const rides = Array.map(day.legs, (leg, index) =>
			lineRide(day, leg, index, {now, ...options, twin: (services[serviceOf(leg)]?.length ?? 0) > 1})
		)
		return {date: Array.headNonEmpty(rides).date, id: day.id, rides}
	})
	// Two bookings of one day say it once.
	return Array.map(lines, (line, index) => {
		const before = pipe(lines, Array.get(Number.decrement(index)), Option.flatMap(Struct.get('date')))
		// Today says its name only after another day, which would lend it its date.
		const date = Option.orElse(line.date, () => Option.as(before, 'Today'))
		return {...line, date: Option.filter(date, said => !Option.contains(before, said))}
	})
})

// The lines by travel day: two bookings of one day stand together, under its date.
export function dayLines(lines: readonly TripLine[]) {
	return Array.chop(lines, left => {
		const [same, later] = Array.span(Array.tailNonEmpty(left), line => Option.isNone(line.date))
		return [Array.prepend(same, Array.headNonEmpty(left)), later]
	})
}

// What a chat is answered with: the rides of the day the page opens, after those that will not run and it leaves in place of. None once every ride is travelled.
export function nextRides(board: Itinerary, now: DateTime.Utc) {
	const lines = tripLines(board, now, {past: false})
	return Array.findFirst(lines, (line, at) =>
		pipe(
			line.rides,
			Option.liftPredicate(
				Array.some(ride => Option.exists(board.next, leg => leg.id === ride.id) && Option.isSome(ride.left))
			),
			Option.map(rides => [
				...pipe(
					lines,
					Array.take(at),
					Array.flatMap(Struct.get('rides')),
					Array.filter(ride => Option.isSome(ride.failed) && !ride.over)
				),
				...rides
			])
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
	// Tickets that are not to be read have no codes on the way.
	const codes = Option.orElse(screen.codes(ride.id, screen.preview.codes), () =>
		Option.liftPredicate(Array.empty<string>(), () => !screen.reading.wanted)
	)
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

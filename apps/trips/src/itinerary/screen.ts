import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import {bookedPlaces, boardingPost, postMove, stationChange, troubleOf} from './shared.ts'
import type {ProblemStatus} from './shared.ts'

import {comingOf, journeyOf, pastOf} from '#connections/shared.ts'
import type {Flight, FlightDocument, FlightId, FlightList, Mode} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	arrived,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	endsOf,
	gateAt,
	lastKnownGate,
	isBooked,
	labelled,
	line,
	mapsLink,
	postOf,
	shortEndsOf,
	titleOf
} from '#flights/shared.ts'
import {MODE_SYMBOLS} from '#home/screen.ts'
import {boardsAt, changeOf, delayOf, divertedOf, legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

export type Leg = ReturnType<typeof legOf>

// A warning said where it applies, in the colour of how bad it is.
type LegNotice = {readonly status: ProblemStatus; readonly text: string}

// Where the travellers sit: their seats, or a train's coach when the ticket prints no seat, which is never called a seat.
export type PlaceKind = typeof PlaceKind.Type
export const PlaceKind = Schema.Literals(['coach', 'seat'])

export type Places = {readonly kind: PlaceKind; readonly label: string; readonly value: string}

// A late departure as every screen marks it, whether the timetable is fresh or stale: `+20 min`.
export function delayText(minutes: number) {
	return `+${spanOf(Duration.minutes(minutes))}`
}

export function placesOf(flight: Flight) {
	const places = bookedPlaces(flight)
	if (Array.isReadonlyArrayNonEmpty(places.seats)) {
		return Option.some<Places>({kind: 'seat', label: places.seats.length > 1 ? 'Seats' : 'Seat', value: places.text})
	}
	return Option.liftPredicate<Places>(
		{kind: 'coach', label: places.coaches.length > 1 ? 'Coaches' : 'Coach', value: Array.join(places.coaches, ' · ')},
		() => Array.isReadonlyArrayNonEmpty(places.coaches)
	)
}

// A leg's or a day's state in the system's colours, with its words: Arrived 15:56, In 14 min, Platform 9 → 11, Cancelled.
export type LegState = {readonly state: State; readonly text: string}

// How long until a departure: "In 14 min", "In 2 h 05 min", then "Tomorrow" or "In 3 days" from a day out.
function waitWords(flight: Flight, now: DateTime.Utc) {
	const wait = DateTime.distance(now, departureOf(flight))
	const days = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (days === 1 && Duration.isGreaterThan(wait, Duration.hours(12))) return 'Tomorrow'
	if (days > 1) return `In ${days} days`
	return `In ${spanOf(wait)}`
}

// Stops follow the departure station’s clock in both the timeline and the pass.
export function stopsOf(flight: Flight) {
	return pipe(
		flight.live,
		Option.flatMap(Struct.get('stops')),
		Option.getOrElse(Array.empty),
		Array.map((stop, index) => ({id: `stop-${index}`, name: stop.name, time: clockIn(stop.at, flight.from.timeZone)}))
	)
}

function legOf(
	day: Journey,
	index: number,
	now: DateTime.Utc,
	ticket: Option.Option<FlightDocument['id']>,
	options: {readonly current?: boolean; readonly next?: Option.Option<FlightId>}
) {
	const flight = day[index] ?? Array.headNonEmpty(day)
	const problem = troubleOf(flight, now)
	const going = !arrived(flight, now)
	const late = going && delayOf(flight) >= 5
	// A saved board's gate, or a stale one, is only the last known: never current, never a change.
	const report = gateAt(flight, now)
	const posted = Option.filter(report.current, () => Option.isNone(lastKnownGate(flight, now, options)))
	const previous = Option.flatMap(posted, () => report.previous)
	const changed = going && Option.isSome(previous)
	const overnight = daysBetween(
		departureOf(Array.headNonEmpty(day)),
		Array.headNonEmpty(day).from.timeZone,
		departureOf(flight),
		flight.from.timeZone
	)
	const ends = endsOf(flight)
	// What needs attention: a problem, else its delay and a platform it moved from, said together.
	const issue = pipe(
		problem,
		Option.map(found => ({status: found.status, text: found.reason}) satisfies LegNotice),
		Option.orElse(() =>
			pipe(
				line([
					Option.liftPredicate(delayText(delayOf(flight)), () => late),
					Option.flatMap(previous, was =>
						pipe(
							posted,
							Option.filter(() => changed),
							Option.map(current => postMove(postOf(flight), was, current))
						)
					)
				]),
				Option.liftPredicate(String.isNonEmpty),
				Option.map(text => ({status: 'warning', text}) satisfies LegNotice)
			)
		)
	)
	const arrives = arrivalClockOf(flight)
	// Where it stands: failed, arrived, needing attention, under way or next, else waiting at its platform.
	const state = Option.getOrElse(
		Option.firstSomeOf<LegState>([
			Option.liftPredicate({state: 'error', text: 'Cancelled'} satisfies LegState, () => cancelledOf(flight)),
			Option.liftPredicate({state: 'error', text: 'Diverted'} satisfies LegState, () => divertedOf(flight)),
			Option.liftPredicate({state: 'healthy', text: `Arrived ${arrives}`} satisfies LegState, () => !going),
			Option.map(issue, found => ({state: found.status, text: found.text}) satisfies LegState),
			Option.liftPredicate({state: 'progress', text: `Arrives ${arrives}`} satisfies LegState, () =>
				DateTime.isGreaterThanOrEqualTo(now, departureOf(flight))
			),
			Option.liftPredicate({state: 'progress', text: waitWords(flight, now)} satisfies LegState, () =>
				Option.exists(options.next ?? Option.none(), found => found === flight.id)
			)
		]),
		() =>
			({
				state: 'inactive',
				text: Option.getOrElse(boardingPost(flight, now, options), Function.constant('Scheduled'))
			}) satisfies LegState
	)
	const departs = `${clockIn(departureOf(flight), flight.from.timeZone)}${overnight > 0 ? ` +${overnight}` : ''}`
	// Its current gate or platform while it is still to go; a last known one is the detail's to tell.
	const gate = Option.filter(posted, () => going && !cancelledOf(flight))
	const short = shortEndsOf(flight)
	// The change after it, to the day's next leg: its time, then the platforms it crosses, or the stations when it changes them; tight once it shrank.
	const onward = pipe(
		day,
		Array.get(Number.increment(index)),
		Option.filter(next => !cancelledOf(next) && !cancelledOf(flight)),
		Option.map(next =>
			pipe(
				changeOf(flight, next),
				Option.filter(change => Duration.isPositive(change.now)),
				Option.match({
					onNone: () => ({instruction: 'Connection at risk', tight: true, wait: ''}),
					onSome: change => ({
						instruction: pipe(
							stationChange(flight, next),
							Option.orElse(() =>
								pipe(
									Option.all({
										from: Option.flatMap(flight.live, Struct.get('arrivalPlatform')),
										to: DateTime.isGreaterThanOrEqualTo(now, departureOf(next))
											? gateAt(next, now).lastKnown
											: gateAt(next, now).current
									}),
									Option.filter(() => flight.mode === 'train' && next.mode === 'train' && options.current !== false),
									Option.map(posts => postMove('Platform', posts.from, posts.to))
								)
							),
							Option.getOrElse(() => (flight.mode === 'train' && next.mode === 'train' ? 'Change trains' : 'Change'))
						),
						tight: change.tight,
						wait: spanOf(change.now)
					})
				})
			)
		)
	)
	return {
		arrives,
		// Its post moved since it was first posted.
		changed,
		departs,
		// Its two ends told apart at a glance, under its number: "VCE → CDG", "MI C.le → RM Termini".
		ends: `${short.from} → ${short.to}`,
		from: flight.mode === 'flight' ? ends.from : flight.from.name,
		gate,
		id: flight.id,
		// What VoiceOver says for the row: its number, its stations in full, its departure and gate, then its state and the change after it.
		label: Array.join(
			Array.getSomes([
				Option.some(titleOf(flight)),
				Option.some(`${flight.from.name} to ${flight.to.name}`),
				Option.some(departs),
				Option.map(gate, value => `${postOf(flight)}${changed ? ' changed to' : ''} ${value}`),
				// The warning also includes the previous post. Speak the new one once, keeping a concurrent delay.
				changed && Option.isNone(problem)
					? Option.liftPredicate(delayText(delayOf(flight)), () => late)
					: Option.liftPredicate(state.text, () => state.state !== 'inactive'),
				Option.map(onward, change => String.trim(`${change.wait} ${change.instruction}`))
			]),
			', '
		),
		// Its departure moved five minutes or more.
		late,
		mode: flight.mode,
		number: titleOf(flight),
		onward,
		// Where it is boarded, once posted and while it is still to go: "Platform 9", else "Last known platform 9".
		post: pipe(
			labelled(postOf(flight), posted),
			Option.orElse(() => Option.map(lastKnownGate(flight, now, options), last => `${last.label} ${last.value}`)),
			Option.filter(() => going && !cancelledOf(flight))
		),
		state,
		stops: stopsOf(flight),
		symbol: MODE_SYMBOLS[flight.mode],
		ticket,
		to: flight.mode === 'flight' ? ends.to : flight.to.name
	}
}

// The day a leg leaves, where it leaves, as the list heads it: "Today", "Tomorrow", else "Fri 11 Dec".
export function dayWords(flight: Flight, now: DateTime.Utc) {
	const ahead = daysBetween(now, flight.from.timeZone, departureOf(flight), flight.from.timeZone)
	if (ahead === 0) return 'Today'
	if (ahead === 1) return 'Tomorrow'
	return inZone(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), 'weekday')
}

// The leg the day waits on, told large: its two ends with their times and any delay, then boarding, where it is boarded with the post it moved from, and where the travellers sit.
function nextOf(
	flight: Flight,
	now: DateTime.Utc,
	documents: readonly FlightDocument[],
	options: {readonly current?: boolean}
) {
	const last = lastKnownGate(flight, now, options)
	const tickets = Array.filter(documents, doc => doc.flightId === flight.id)
	const ends = endsOf(flight)
	const gate = gateAt(flight, now)
	const going = !arrived(flight, now) && !cancelledOf(flight)
	const minutes = delayOf(flight)
	return {
		arrives: arrivalClockOf(flight),
		boarding: pipe(
			flight.boardingAt,
			Option.filter(() => going && flight.mode === 'flight'),
			Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
		),
		carrier: flight.airline,
		delay: Option.liftPredicate(delayText(minutes), () => going && minutes >= 5),
		departs: clockIn(departureOf(flight), flight.from.timeZone),
		directions: Option.liftPredicate(mapsLink(flight.from, 'directions'), () =>
			Array.some(flight.travellers, isBooked)
		),
		from: ends.from,
		fromCity: flight.mode === 'flight' ? cityOf(flight.from) : flight.from.name,
		id: flight.id,
		issue: Option.match(last, {
			onNone: () =>
				Option.map(troubleOf(flight, now), issue => ({status: issue.status, text: issue.reason}) satisfies LegNotice),
			onSome: found =>
				Option.some<LegNotice>({status: 'warning', text: `${found.label} ${found.value} · checked ${found.checked}`})
		}),
		mode: flight.mode satisfies Mode,
		number: titleOf(flight),
		places: Option.filter(placesOf(flight), () => going),
		post: pipe(
			gate.current,
			Option.filter(() => going && Option.isNone(last)),
			Option.map(current => ({label: postOf(flight), value: current, was: gate.previous}))
		),
		symbol: MODE_SYMBOLS[flight.mode],
		tickets: Array.map(tickets, Struct.get('id')),
		to: ends.to,
		toCity: flight.mode === 'flight' ? cityOf(flight.to) : flight.to.name,
		when: dayWords(flight, now)
	}
}

// One travel day: its date, its route and how long it takes, and each leg.
function daySection(
	day: Journey,
	now: DateTime.Utc,
	tickets: HashMap.HashMap<FlightId, FlightDocument['id']>,
	options: {readonly coming: boolean; readonly current?: boolean; readonly next: Option.Option<FlightId>}
) {
	const first = Array.headNonEmpty(day)
	const last = Array.lastNonEmpty(day)
	const start = departureOf(first)

	const legs = Array.map(day, (flight, index) => legOf(day, index, now, HashMap.get(tickets, flight.id), options))
	return {
		// Still ahead or under way, rather than travelled.
		coming: options.coming,
		duration: spanOf(DateTime.distance(start, arrivalOf(last))),
		key: first.id,
		legs,
		// The cities it starts and ends in, or the stations when both are in one city.
		route:
			cityOf(first.from) === cityOf(last.to)
				? `${first.from.name} → ${last.to.name}`
				: `${cityOf(first.from)} → ${cityOf(last.to)}`,
		title: dayWords(first, now)
	}
}

export function positionOf(flight: Flight, flights: FlightList) {
	const day = Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)
	const index = pipe(
		day,
		Array.findFirstIndex(item => item.id === flight.id),
		Option.getOrElse(Function.constant(0))
	)
	return {day, index, next: Array.get(day, Number.increment(index))}
}

export type Itinerary = ReturnType<typeof itinerary>

// Keep the complete connection, including legs already travelled, until the last leg moves into Past.
export function itinerary(
	flights: FlightList,
	now: DateTime.Utc,
	documents: readonly FlightDocument[],
	options: {readonly current?: boolean} = {}
) {
	const coming = comingOf(flights, now)
	const tickets = HashMap.fromIterable(Array.map(Array.reverse(documents), doc => Tuple.make(doc.flightId, doc.id)))
	const days = pipe(
		coming,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const active = HashSet.fromIterable(Array.flatMap(days, day => Array.map(day, Struct.get('id'))))
	const past = Array.filter(pastOf(flights, now), flight => !HashSet.has(active, flight.id))
	// The departure the list waits on: the first leg of the coming days still to leave.
	const nextId = pipe(
		days,
		Array.flatten,
		Array.findFirst(
			flight => !cancelledOf(flight) && !arrived(flight, now) && DateTime.isLessThan(now, departureOf(flight))
		),
		Option.map(Struct.get('id'))
	)
	// Each travel day whole, the coming ones first, then the past ones latest first.
	const history = pipe(
		past,
		Array.map(flight => Option.getOrElse(journeyOf(flights, flight), () => [flight] as const)),
		Array.dedupe
	)
	const sections = [
		...Array.map(days, day => daySection(day, now, tickets, {...options, coming: true, next: nextId})),
		...Array.map(history, day => daySection(day, now, tickets, {...options, coming: false, next: nextId}))
	]
	// The first day's leg still to arrive, or the one that will not go.
	const next = pipe(
		Array.head(days),
		Option.map(day => day[legIndexOf(day, now)] ?? Array.headNonEmpty(day)),
		Option.map(flight => nextOf(flight, now, documents, options))
	)
	return {
		coming: coming.length,
		count: HashSet.size(active) + past.length,
		latest: Array.isArrayEmpty(coming) ? Array.findFirst(past, flight => !cancelledOf(flight)) : Option.none<Flight>(),
		next,
		sections
	}
}

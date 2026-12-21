import {Array, DateTime, Duration, Function, Number, Option, String, Struct, pipe} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {DocumentId} from '#flights/contract.ts'
import {PLACE_WORDS, cityOf, daysBetween, travellersLine} from '#flights/shared.ts'
import type {Itinerary, Leg, TripDay, TripDocument} from '#itinerary/screen.ts'
import {bookingLine} from '#pass/screen.ts'

const ERROR: State = 'error'
const WARNING: State = 'warning'

export function ticketOf(documents: readonly TripDocument[], chosen: Option.Option<DocumentId>) {
	if (documents.length === 1) return Array.head(documents)
	return Array.findFirst(documents, doc => Option.contains(chosen, doc.id))
}

// Whether a ticket opens here: kept on this device, or the server answers.
export function ticketNote(screen: Pick<TripsScreen, 'local'>, doc: TripDocument) {
	if (doc.saved) return Option.some('Saved offline')
	return Option.liftPredicate('Unavailable offline', () => screen.local)
}

// What Trips says with no train yet, and in a ticket's place when it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	coming: 'Coming up',
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.',
	search: 'Search trains',
	travelled: 'Travelled'
} as const

export const TRIPS_SYMBOL = 'tram.fill'

// What the search narrows the trips to: each travel day, kept whole, with a train whose stations or number hold the text, in the order given; every day while the search is empty.
function matchingDays(days: readonly TripDay[], query: string) {
	const text = String.toLowerCase(String.trim(query))
	if (String.isEmpty(text)) return days
	return Array.filter(days, day =>
		Array.some(day.legs, leg =>
			Array.some([leg.from, leg.to, leg.fromShort, leg.toShort, leg.number], field =>
				String.includes(String.toLowerCase(field), text)
			)
		)
	)
}

// Keep day ordering and search identical in every list of trips.
export function shownDays(flights: Itinerary, query: string) {
	return {past: matchingDays(flights.past, query), upcoming: matchingDays(flights.upcoming, query)}
}

// A value that can move while it is watched: as it stands, the one it replaced struck beside it, and the ink it takes.
export type Moving = {readonly tone: Option.Option<State>; readonly value: string; readonly was: Option.Option<string>}

function moving(leg: Leg, value: string, was: Option.Option<string>) {
	return {
		tone: Option.liftPredicate(
			leg.state.state === 'error' ? ERROR : WARNING,
			() => Option.isSome(was) || leg.state.state === 'error'
		),
		value,
		was
	} satisfies Moving
}

// A platform or gate in words: `Platform 9, was 7`, `Platform 9 at 21:40`.
export function spokenPost(post: {
	readonly label: string
	readonly seenAt: Option.Option<string>
	readonly value: string
	readonly was: Option.Option<string>
}) {
	return Array.join(
		[
			`${post.label} ${post.value}`,
			...Option.toArray(Option.map(post.seenAt, at => ` at ${at}`)),
			...Option.toArray(Option.map(post.was, was => `, was ${was}`))
		],
		''
	)
}

// One leg as every surface shows it: its service, where to stand, when, and who sits where.
function legCard(day: TripDay, leg: Leg, index: number) {
	const flight = day.journey[index] ?? Array.headNonEmpty(day.journey)
	// Where it is boarded: the platform, gate or bay that holds now, or the one last seen and when, dimmed, once nobody can say it still holds.
	const post = pipe(
		leg.gate,
		Option.map(gate => ({...moving(leg, gate.value, gate.previous), label: gate.label, seenAt: Option.none<string>()})),
		Option.orElse(() =>
			Option.map(leg.seen, seen => ({
				label: seen.label,
				seenAt: Option.some(seen.at),
				tone: Option.none<State>(),
				value: seen.value,
				was: Option.none<string>()
			}))
		)
	)
	// The change onto it in the state it asks for: one that no longer works in the error's ink, a tight one in the warning's, an easy one in none.
	const change = pipe(
		Array.get(day.legs, Number.decrement(index)),
		Option.filter(() => index > 0),
		Option.flatMap(Struct.get('onward')),
		Option.map(found => ({
			text: found.text,
			tone: Option.liftPredicate(found.state === 'broken' ? ERROR : WARNING, () => found.state !== 'fine'),
			wait: found.wait
		}))
	)
	const failed = Option.liftPredicate(leg.state.text, () => leg.state.state === 'error')
	const flying = leg.mode === 'flight'
	const places = Array.getSomes([
		Option.map(leg.carriage, PLACE_WORDS.coach),
		Option.map(leg.boarding, at => `Boards ${at}`),
		pipe(
			flight.live,
			Option.flatMap(Struct.get('departureTerminal')),
			Option.filter(() => flying && !leg.past),
			Option.map(terminal => `Terminal ${terminal}`)
		),
		pipe(
			travellersLine(flight, Struct.get('boardingGroup')),
			Option.filter(() => flying && !leg.past),
			Option.map(group => `Group ${group}`)
		)
	])
	return {
		arrives: moving(leg, leg.arrives, leg.arrivesWas),
		booking: bookingLine(flight),
		change,
		departs: moving(leg, leg.departs, leg.departsWas),
		// It will not run: said in the platform's place, since there is none to go to.
		failed,
		from: leg.from,
		fromCity: leg.fromCity,
		id: leg.id,
		// The leg in one sentence for VoiceOver and the screen reader, booked times and all.
		label: Array.join(
			[
				leg.number,
				...Option.toArray(failed),
				...Option.toArray(Option.map(post, found => spokenPost(found))),
				`${leg.from}, ${leg.departs}`,
				...Option.toArray(Option.map(leg.departsWas, was => `booked ${was}`)),
				`${leg.to}, ${leg.arrives}`,
				...Option.toArray(Option.map(leg.arrivesWas, was => `booked ${was}`)),
				...places
			],
			', '
		),
		number: leg.number,
		past: leg.past,
		// Its coach, or when a flight boards.
		places: Array.join(places, ', '),
		post,
		seats: leg.seats,
		symbol: leg.symbol,
		to: leg.to,
		// How long it rides, to draw it to scale.
		weight: Duration.toMinutes(DateTime.distance(leg.departsAt, leg.arrivesAt))
	}
}

export type LegCard = ReturnType<typeof legCard>

// The leg the trip is at: the first still to arrive, the last once all have.
function legNow(day: TripDay) {
	return pipe(
		day.legs,
		Array.findFirst(leg => !leg.past),
		Option.getOrElse(() => Array.lastNonEmpty(day.legs))
	)
}

function dateOf(day: TripDay) {
	return inZone(
		DateTime.makeZonedUnsafe(Array.headNonEmpty(day.legs).departsAt, {
			timeZone: Array.headNonEmpty(day.journey).from.timeZone
		}),
		'day'
	)
}

// What broke the rest of the trip while the leg under way still runs: a next train that will not, or one it can no longer reach.
function brokenOf(day: TripDay) {
	return pipe(
		day.legs,
		Array.filter(leg => !leg.past),
		Array.map(leg =>
			pipe(
				leg.onward,
				Option.filter(change => change.state === 'broken'),
				Option.map(change => `${change.text}, ${change.number}`)
			)
		),
		Array.getSomes,
		Array.head
	)
}

function startCity(day: TripDay) {
	return cityOf(Array.headNonEmpty(day.journey).from)
}

// What the page opens with: the time left, large, and what it leads to. A trip two days out or more counts whole days; one that broke says so in its place.
function leadOf(day: TripDay, now: DateTime.Utc) {
	const leg = legNow(day)
	const last = Array.lastNonEmpty(day.legs)
	const first = Array.headNonEmpty(day.journey)
	const changes = Number.decrement(day.legs.length)
	const count = Option.liftPredicate(countOf(changes, 'change', 'changes'), () => changes > 0)
	const none = Option.none<State>()
	if (day.past || (last.past && leg.past)) {
		return {note: `${startCity(day)} to ${last.toCity}`, noteTone: none, tone: none, value: dateOf(day)}
	}
	if (leg.state.state === 'error') {
		return {
			note: `${leg.number} to ${leg.toCity}, ${leg.departs}`,
			noteTone: none,
			tone: Option.some<State>('error'),
			value: leg.state.text
		}
	}
	const aboard = DateTime.isGreaterThanOrEqualTo(now, leg.departsAt)
	const days = daysBetween(now, first.from.timeZone, leg.departsAt, first.from.timeZone)
	// A departure past midnight tonight is still tonight's, so it is told by when it arrives, not by its day.
	const later = days >= 1 && DateTime.isGreaterThan(leg.departsAt, DateTime.add(now, {hours: 12}))
	const until = days >= 2 ? countOf(days, 'day', 'days') : spanOf(DateTime.distance(now, leg.departsAt))
	const broken = brokenOf(day)
	// On board, the time left is to where this leg ends.
	const end = aboard ? leg : last
	return {
		note: Option.getOrElse(broken, () =>
			Array.join(
				[
					`to ${end.toCity}`,
					...(later
						? [inZone(DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: first.from.timeZone}), 'weekday')]
						: []),
					...(later ? [] : [end.arrives]),
					...Option.toArray(Option.filter(count, () => !aboard || leg.id !== last.id))
				],
				', '
			)
		),
		noteTone: Option.map(broken, Function.constant(ERROR)),
		tone: none,
		value: aboard ? spanOf(DateTime.distance(now, leg.arrivesAt)) : until
	}
}

// What needs a look about the leg the trip is at, in one line: `12 min late, platform changed`.
function troubleLine(day: TripDay) {
	const leg = legNow(day)
	const broken = brokenOf(day)
	if (Option.isSome(broken)) return Option.map(broken, text => ({text, tone: Option.some(ERROR)}))
	return pipe(
		Array.getSomes([
			Option.filter(leg.lateText, () => Option.exists(leg.late, minutes => minutes >= 1)),
			pipe(
				leg.gate,
				Option.filter(Struct.get('changed')),
				Option.map(gate => `${String.toLowerCase(gate.label)} changed`)
			)
		]),
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(parts => ({text: Array.join(parts, ', '), tone: Option.some(WARNING)}))
	)
}

// A trip as its page shows it: the time left, then every leg with the change before it.
export function tripOf(day: TripDay, now: DateTime.Utc) {
	return {
		id: day.id,
		lead: leadOf(day, now),
		legs: Array.map(day.legs, (leg, index) => legCard(day, leg, index)),
		trouble: troubleLine(day)
	}
}

export type Trip = ReturnType<typeof tripOf>

// A trip as one line of a list and one stop of the iPhone's sidebar: its date, its ends and when it leaves, in the ink of what went wrong.
export function dayRow(day: TripDay) {
	const first = Array.headNonEmpty(day.legs)
	const last = Array.lastNonEmpty(day.legs)
	const same = startCity(day) === last.toCity
	const from = same ? first.from : startCity(day)
	const to = same ? last.to : last.toCity
	const alert = pipe(
		day.badge,
		Option.filter(badge => badge.state === 'error' || badge.state === 'warning'),
		Option.map(badge => ({state: badge.state, text: badge.text})),
		Option.orElse(() =>
			pipe(
				first.lateText,
				Option.filter(() => day.coming && Option.exists(first.late, minutes => minutes >= 1)),
				Option.map(text => ({state: WARNING, text}))
			)
		)
	)
	return {
		alert,
		date: dateOf(day),
		from,
		id: day.id,
		label: Array.join(
			[dateOf(day), `${from} to ${to}`, first.departs, ...Option.toArray(Option.map(alert, Struct.get('text')))],
			', '
		),
		past: day.past,
		symbol: day.symbol,
		time: first.departs,
		to
	}
}

export type DayRow = ReturnType<typeof dayRow>

// The trip the app opens on: the first with a leg still to arrive, else the last one travelled.
export function nextDayOf(flights: Itinerary) {
	return pipe(
		flights.upcoming,
		Array.findFirst(day => Array.some(day.legs, leg => !leg.past)),
		Option.orElse(() => Array.head(flights.upcoming)),
		Option.orElse(() => Array.head(flights.past))
	)
}

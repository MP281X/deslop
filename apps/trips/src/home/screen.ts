import {Array, DateTime, Duration, Function, Number, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import {Tone} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import type {Itinerary, TripDay} from '#itinerary/screen.ts'
import type {Change, Leg} from '#itinerary/shared.ts'
import {CHECK_DEPARTURE, legIndexOf} from '#journey/shared.ts'
import {PLACE_WORDS, cityOf, daysBetween, labelled, placeAndDay} from '#rides/shared.ts'

const ERROR: Tone = 'error'
const WARNING: Tone = 'warning'
const ANY_SEAT = 'Any seat'

// What Trips says with no train yet and in a ticket's place when it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.'
} as const

export const TRIPS_SYMBOL = 'tram.fill'

// A value that can move while it is watched: as it stands, the one it replaced, and the ink it takes.
type Moving = {readonly tone: Option.Option<Tone>; readonly value: string; readonly was: Option.Option<string>}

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

// One leg as every surface shows it: its service, where to stand, when, and where to sit.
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
			value: gate.value,
			was: gate.previous
		})),
		Option.orElse(() =>
			Option.map(leg.seen, seen => ({
				label: seen.label,
				seenAt: Option.some(seen.at),
				tone: Option.none<Tone>(),
				value: seen.value,
				was: Option.none<string>()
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
	const departs = moving(
		leg,
		leg.departs,
		Option.filter(leg.departsWas, () => DateTime.isGreaterThan(leg.departsAt, ride.departs))
	)
	const arrives = moving(
		leg,
		leg.arrives,
		Option.filter(leg.arrivesWas, () => DateTime.isGreaterThan(leg.arrivesAt, ride.arrives))
	)
	return {
		anySeat,
		arrives,
		departs,
		// It will not run, or not all the way: said in the platform's place where there is room for one.
		failed,
		id: leg.id,
		// The leg in one sentence for VoiceOver and the screen reader, with what its colours say.
		label: Array.join(
			[
				leg.number,
				...Option.toArray(failed),
				...Option.toArray(
					Option.map(post, found =>
						Option.match(found.seenAt, {
							onNone: () => `${found.label} ${found.value}${Option.isSome(found.was) ? ' changed' : ''}`,
							onSome: at => `${found.label} ${found.value} at ${at}`
						})
					)
				),
				`${leg.from}, ${leg.departs}${Option.isSome(departs.was) ? ' late' : ''}`,
				`${leg.to}, ${leg.arrives}${Option.isSome(arrives.was) ? ' late' : ''}`,
				...places,
				...Option.toArray(Option.map(leg.seat, found => `Seat ${found}`))
			],
			', '
		),
		number: leg.number,
		// Its coach, or when a flight boards.
		places: Array.join(places, ', '),
		post,
		seat: leg.seat
	}
}

// The leg the trip is at, as the whole app counts it: the first still to arrive, the last once all have.
function legNow(day: TripDay, now: DateTime.Utc) {
	return day.legs[legIndexOf(day.journey, now)] ?? Array.lastNonEmpty(day.legs)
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

// What the page opens with: the time left, large, the words over it, and what it leads to. A trip two days out or more counts whole days; one that broke says so in its place.
function leadOf(day: TripDay, now: DateTime.Utc) {
	const leg = legNow(day, now)
	const last = Array.lastNonEmpty(day.legs)
	const first = Array.headNonEmpty(day.journey)
	// The changes still ahead, so the last leg has none.
	const changes = Number.decrement(day.legs.length) - legIndexOf(day.journey, now)
	const count = Option.liftPredicate(countOf(changes, 'change', 'changes'), () => changes > 0)
	const none = Option.none<Tone>()
	if (leg.state.state === 'error') {
		return {
			note: `${leg.number} to ${leg.toCity}, ${leg.departs}`,
			noteTone: none,
			tone: Option.some<Tone>('error'),
			value: leg.state.text
		}
	}
	if (!day.coming || (last.past && leg.past)) {
		const left = DateTime.makeZonedUnsafe(Array.headNonEmpty(day.legs).departsAt, {timeZone: first.from.timeZone})
		return {note: `${cityOf(first.from)} to ${last.toCity}`, noteTone: none, tone: none, value: inZone(left, 'day')}
	}

	const aboard = !leg.still && DateTime.isGreaterThanOrEqualTo(now, leg.departsAt)
	const days = daysBetween(now, first.from.timeZone, leg.departsAt, first.from.timeZone)
	// A departure past midnight tonight is still tonight's, so it is told by when it arrives, not by its day.
	const later = days >= 1 && DateTime.isGreaterThan(leg.departsAt, DateTime.add(now, {hours: 12}))
	const until = days >= 2 ? countOf(days, 'day', 'days') : spanOf(DateTime.distance(now, leg.departsAt))
	const left = aboard ? spanOf(DateTime.distance(now, leg.arrivesAt)) : until
	const broken = brokenOf(day)
	// On board, the time left is to where this leg ends.
	const end = aboard ? leg : last
	const date = inZone(DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: first.from.timeZone}), 'weekday')
	return {
		note: Option.getOrElse(broken, () =>
			Array.join(
				[`to ${end.toCity}`, ...(later ? [date] : []), ...(later ? [] : [end.arrives]), ...Option.toArray(count)],
				', '
			)
		),
		noteTone: Option.map(broken, Function.constant(ERROR)),
		tone: none,
		value: leg.still ? CHECK_DEPARTURE : left
	}
}

// What needs a look about the leg the trip is at, in one line: `12 min late, platform changed`.
function troubleLine(day: TripDay, now: DateTime.Utc) {
	const leg = legNow(day, now)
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

// A trip as it is shown: the time left, then every leg with the change before it, and the one it is at.
export function tripOf(day: TripDay, now: DateTime.Utc) {
	return {
		lead: leadOf(day, now),
		legs: Array.map(day.legs, (leg, index) => legCard(day, leg, index)),
		trouble: troubleLine(day, now)
	}
}

export type Trip = ReturnType<typeof tripOf>

// A departure further off than this is told by its clock and its day, not by the time left.
const COUNTED = Duration.hours(12)

// A stretch of time as a tile's one figure and the words under it: `17` over `min to leave`, `3 h 17` over `to leave`.
function counted(span: string, words: string) {
	return {
		figure: String.replace(span, /\u00A0min$/u, ''),
		words: String.includes(span, '\u00A0h\u00A0') ? words : `min ${words}`
	}
}

// What an open ride that runs leads with: the time left to leave, or to arrive once under way, over a quiet line of where it goes, when and from where, and one of a later arrival; a departure further off, or one travelled, by its clock, where it goes and its day.
function leading(
	leg: Leg,
	card: ReturnType<typeof legCard>,
	options: {readonly name: string; readonly now: DateTime.Utc; readonly past: boolean; readonly today: boolean}
) {
	const none = Option.none<string>()
	const calm = Option.none<Tone>()
	const late = Option.map(card.arrives.was, was => `Arrives ${leg.arrives}, not ${was}`)
	if (options.past) {
		return {figure: leg.departs, late: none, line: none, tone: calm, words: `Went to ${options.name}`}
	}
	if (leg.still) {
		return {
			figure: leg.departs,
			late: none,
			line: Option.some(`To ${leg.toCity} from ${leg.from}`),
			tone: Option.some(WARNING),
			words: String.toLowerCase(CHECK_DEPARTURE)
		}
	}
	if (DateTime.isGreaterThanOrEqualTo(options.now, leg.departsAt)) {
		return {
			...counted(spanOf(DateTime.distance(options.now, leg.arrivesAt)), 'to arrive'),
			late,
			line: Option.some(`To ${leg.toCity}${Option.isSome(late) ? '' : `, ${leg.arrives}`}`),
			tone: calm
		}
	}
	const left = DateTime.distance(options.now, leg.departsAt)
	if (Duration.isGreaterThan(left, COUNTED)) {
		return {
			figure: leg.departs,
			late,
			line: Option.liftPredicate(`From ${leg.from}`, () => options.today),
			tone: card.departs.tone,
			words: `To ${options.name}`
		}
	}
	return {
		...counted(spanOf(left), 'to leave'),
		late,
		line: Option.some(`To ${leg.toCity}, ${leg.departs} from ${leg.from}`),
		tone: card.departs.tone
	}
}

// What a closed ride that runs says: its day and where it goes, or, after a change, the time there is to make it, over a line of what moved.
function closed(
	leg: Leg,
	card: ReturnType<typeof legCard>,
	options: {
		readonly change: Option.Option<Change>
		readonly day: string
		readonly now: DateTime.Utc
		readonly past: boolean
	}
) {
	const none = Option.none<string>()
	const place = {figure: options.day, words: leg.toCity}
	// Once it left, the change is made and only its arrival still matters.
	const ahead = DateTime.isLessThan(options.now, leg.departsAt)
	const change = Option.getOrUndefined(Option.filter(options.change, found => ahead || found.state === 'broken'))
	if (change?.state === 'broken') return {...place, note: none, tone: Option.some(ERROR), words: 'At risk'}
	if (leg.still) return {...place, note: none, tone: Option.some(WARNING), words: CHECK_DEPARTURE}
	const said = Predicate.isUndefined(change)
		? place
		: counted(String.replace(change.text, / to change$/u, ''), 'to change')
	if (change?.state === 'tight') return {...said, note: none, tone: Option.some(WARNING)}
	const note = pipe(
		[
			ahead ? Option.as(card.departs.was, `leaves ${leg.departs}`) : none,
			Option.as(card.arrives.was, `arrives ${leg.arrives}`),
			Option.flatMap(card.post, post =>
				ahead ? Option.as(post.tone, `${String.toLowerCase(post.label)} ${post.value}`) : none
			)
		],
		Option.firstSomeOf,
		Option.filter(() => !options.past)
	)
	return {...said, note, tone: Option.as(note, WARNING)}
}

// Every ride in the order it is travelled, one tile each, closed and open.
export function rideCards(board: Itinerary, now: DateTime.Utc) {
	return pipe(
		board.days,
		Array.flatMap(day => Array.map(day.legs, (leg, index) => ({day, index, leg}))),
		Array.map(placed => {
			const card = legCard(placed.day, placed.leg, placed.index)
			const ride = placed.day.journey[placed.index] ?? Array.headNonEmpty(placed.day.journey)
			const departs = DateTime.makeZonedUnsafe(placed.leg.departsAt, {timeZone: ride.from.timeZone})
			// Quiet once it arrived, or once nobody knows more of it.
			const past = placed.leg.past || !placed.day.coming || placed.day.lost
			const weekday = inZone(departs, 'weekday')
			const change = pipe(
				Array.get(placed.day.legs, Number.decrement(placed.index)),
				Option.filter(() => placed.index > 0 && !past),
				Option.flatMap(Struct.get('onward'))
			)
			const date = `${DateTime.getPart(departs, 'day')}`
			const name = placeAndDay(ride)
			const today = daysBetween(now, ride.from.timeZone, placed.leg.departsAt, ride.from.timeZone) === 0
			return {
				// Heads its menu on the iPhone, for a counter or a call.
				booking: labelled('Booking', ride.reservation.confirmation),
				closed: Option.match(card.failed, {
					onNone: () => closed(placed.leg, card, {change, day: date, now, past}),
					onSome: words => ({figure: date, note: Option.none<string>(), tone: Option.some(ERROR), words})
				}),
				coach: Option.map(placed.leg.coach, PLACE_WORDS.coach),
				id: placed.leg.id,
				label: Array.join([weekday, card.label, ...Option.toArray(Option.map(change, Struct.get('text')))], ', '),
				open: Option.match(card.failed, {
					onNone: () => leading(placed.leg, card, {name, now, past, today}),
					onSome: figure => ({
						figure,
						late: Option.none<string>(),
						line: Option.some(`To ${placed.leg.toCity} from ${placed.leg.from}`),
						tone: Option.some(ERROR),
						words: `${placed.leg.departs}, ${weekday}`
					})
				}),
				past,
				post: Option.map(card.post, post => ({
					label: Array.join(
						[String.toLowerCase(placed.leg.post), ...Option.toArray(Option.map(post.seenAt, at => `at ${at}`))],
						' '
					),
					seen: Option.isSome(post.seenAt),
					tone: post.tone,
					value: post.value
				})),
				// Beside its coach a seat is told by its place alone.
				seat: pipe(
					placed.leg.seat,
					Option.map(seat => (Option.isSome(placed.leg.coach) ? seat : `Seat ${seat}`)),
					Option.orElse(() => Option.liftPredicate(ANY_SEAT, () => card.anySeat))
				),
				symbol: placed.leg.symbol,
				// What a search also finds it by.
				terms: Array.join([cityOf(ride.from), cityOf(ride.to), ...Option.toArray(ride.reservation.confirmation)], ' ')
			}
		})
	)
}

export type RideCard = ReturnType<typeof rideCards>[number]

// A word, or a tone, that the iPhone's Swift views may be sent without.
export const Told = Schema.OptionFromOptionalKey(Schema.String)
export const Ink = Schema.OptionFromOptionalKey(Tone)

// How a ride is boarded: its codes, or what opens its ticket where none can be read off it.
export function boarding(ride: RideCard, screen: TripsScreen) {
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

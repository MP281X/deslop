import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	String,
	Struct,
	pipe,
	HashMap,
	HashSet,
	Schema,
	Tuple
} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import {State} from '@deslop/components/tokens'

import {FlightId, ImportId} from '#flights/contract.ts'
import type {DocumentId, FlightList, ImportReceipt} from '#flights/contract.ts'
import {PLACE_WORDS, cityOf, daysBetween, travellersLine} from '#flights/shared.ts'
import {itinerary} from '#itinerary/screen.ts'
import type {Itinerary, TripDay, TripDocument} from '#itinerary/screen.ts'
import type {Leg} from '#itinerary/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import {bookingLine, LegActionId} from '#pass/screen.ts'
import {boardingCodes} from '#tickets/shared.ts'
import type {BoardingCode} from '#tickets/shared.ts'

const ERROR: State = 'error'
const WARNING: State = 'warning'

export function ticketOf(documents: readonly TripDocument[], chosen: Option.Option<DocumentId>) {
	if (documents.length === 1) return Array.head(documents)
	return Array.findFirst(documents, doc => Option.contains(chosen, doc.id))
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

// The leg the trip is at, as the whole app counts it: the first still to arrive, the last once all have.
function legNow(day: TripDay, now: DateTime.Utc) {
	return day.legs[legIndexOf(day.journey, now)] ?? Array.lastNonEmpty(day.legs)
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
	const leg = legNow(day, now)
	const last = Array.lastNonEmpty(day.legs)
	const first = Array.headNonEmpty(day.journey)
	// The changes still ahead, so the last leg has none.
	const changes = Number.decrement(day.legs.length) - legIndexOf(day.journey, now)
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
					...Option.toArray(count)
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

// A trip as its page shows it: the time left, then every leg with the change before it.
export function tripOf(day: TripDay, now: DateTime.Utc) {
	return {
		id: day.id,
		lead: leadOf(day, now),
		legs: Array.map(day.legs, (leg, index) => legCard(day, leg, index)),
		trouble: troubleLine(day, now)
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

// The trip the app opens on: the first with a leg still to arrive, else the last one travelled.
export function nextDayOf(flights: Itinerary) {
	return pipe(
		flights.upcoming,
		Array.findFirst(day => Array.some(day.legs, leg => !leg.past)),
		Option.orElse(() => Array.head(flights.upcoming)),
		Option.orElse(() => Array.head(flights.past))
	)
}

export type Told = typeof Told.Type
// A trip as the iPhone's Swift views draw it, in the app and in the share sheet: the same card from the same JSON, so a ticket read in the sheet is already the trip it opens in Trips.
export const Told = Schema.OptionFromOptionalKey(Schema.String)
export type Ink = typeof Ink.Type
export const Ink = Schema.OptionFromOptionalKey(State)

export type Moved = typeof Moved.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON the Swift views decode
export const Moved = Schema.Struct({tone: Ink, value: Schema.String, was: Told})

export type TripCard = typeof TripCard.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded whole into the JSON the Swift views decode
export const TripCard = Schema.Struct({
	id: FlightId,
	lead: Schema.Struct({note: Schema.String, noteTone: Ink, tone: Ink, value: Schema.String}),
	legs: Schema.Array(
		Schema.Struct({
			actions: Schema.Array(
				Schema.Struct({destructive: Schema.Boolean, id: LegActionId, label: Schema.String, symbol: Schema.String})
			),
			arrives: Moved,
			booking: Told,
			change: Schema.OptionFromOptionalKey(Schema.Struct({text: Schema.String, tone: Ink})),
			departs: Moved,
			failed: Told,
			from: Schema.String,
			id: FlightId,
			label: Schema.String,
			number: Schema.String,
			past: Schema.Boolean,
			places: Schema.String,
			post: Schema.OptionFromOptionalKey(
				Schema.Struct({label: Schema.String, seenAt: Told, tone: Ink, value: Schema.String, was: Told})
			),
			// Its ticket is still being read, so its tiles keep room for the codes on their way.
			reading: Schema.Boolean,
			symbol: Schema.String,
			// Each traveller's place, with the code it is scanned by once their ticket is read.
			tiles: Schema.Array(Schema.Struct({code: Told, name: Told, seat: Told})),
			to: Schema.String,
			// The action that opens its Wallet pass, where no code of its own can be shown.
			wallet: Schema.OptionFromOptionalKey(LegActionId)
		})
	)
})

// Each traveller's code over their seat and name; one code for everyone carries every seat, codes nobody is named on are only counted, and with no code the seats still stand.
export function tilesOf(leg: LegCard, codes: readonly BoardingCode[]) {
	if (Array.isReadonlyArrayEmpty(codes)) {
		return pipe(
			leg.seats,
			Array.filter(seat => Option.isSome(seat.seat)),
			Array.map(seat => ({code: Option.none(), name: seat.name, seat: seat.seat}))
		)
	}
	const everyone = pipe(
		leg.seats,
		Array.map(Struct.get('seat')),
		Array.getSomes,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty)
	)
	return Array.map(codes, (found, index) =>
		Option.match(found.traveller, {
			onNone: () =>
				codes.length === 1
					? {code: Option.some(found.src), name: Option.none(), seat: everyone}
					: {
							code: Option.some(found.src),
							name: Option.some(`${Number.increment(index)} of ${codes.length}`),
							seat: Option.none()
						},
			onSome: traveller => {
				const place = Array.findFirst(leg.seats, seat => seat.traveller === traveller)
				return {
					code: Option.some(found.src),
					name: Option.flatMap(place, Struct.get('name')),
					seat: Option.flatMap(place, Struct.get('seat'))
				}
			}
		})
	)
}

export function tripCard(
	trip: Trip,
	ticketed: (leg: LegCard) => {
		readonly actions: TripCard['legs'][number]['actions']
		readonly codes: Option.Option<readonly BoardingCode[]>
		readonly wallet: Option.Option<LegActionId>
	}
): TripCard {
	return {
		id: trip.id,
		lead: trip.lead,
		legs: Array.map(trip.legs, leg => {
			const ticket = ticketed(leg)
			return {
				...Struct.pick(leg, [
					'arrives',
					'booking',
					'departs',
					'failed',
					'from',
					'id',
					'label',
					'number',
					'past',
					'places',
					'post',
					'symbol',
					'to'
				]),
				actions: ticket.actions,
				change: Option.map(leg.change, Struct.pick(['text', 'tone'])),
				reading: Option.isNone(ticket.codes),
				tiles: tilesOf(leg, Option.getOrElse(ticket.codes, Array.empty<BoardingCode>)),
				wallet: ticket.wallet
			}
		})
	}
}

// The trip a share landed in, as the sheet shows it in the tickets' place: the first day each ticket touched, their own trains alone, each with its codes.
export function sharedCard(
	shares: readonly {readonly receipt: ImportReceipt; readonly texts: readonly string[]}[],
	flights: FlightList,
	now: DateTime.Utc
) {
	const board = itinerary(flights, now, [])
	function dayOf(legs: HashSet.HashSet<FlightId>) {
		return Array.findFirst(board.sections, day => Array.some(day.legs, leg => HashSet.has(legs, leg.id)))
	}
	// Every code is told by its place among all the tickets' codes, in the order they were sent.
	const [, tickets] = Array.mapAccum(shares, 0, (before, share) => {
		const touched = HashSet.fromIterable([
			...share.receipt.inserted.ids,
			...share.receipt.updated.ids,
			...share.receipt.unchanged.ids,
			...share.receipt.cancelled
		])
		return [
			before + share.texts.length,
			{
				codes: Array.map(share.texts, (text, index) => ({src: `${before + index}`, text})),
				// A ticket moved to another day also touches the one it left, so the day it is good for comes first.
				day: pipe(
					touched,
					HashSet.difference(HashSet.fromIterable(share.receipt.cancelled)),
					dayOf,
					Option.orElse(() => dayOf(touched))
				),
				served: Array.filter(flights, flight => HashSet.has(touched, flight.id))
			}
		]
	})
	const codes = pipe(
		tickets,
		Array.flatMap(Struct.get('served')),
		Array.map(flight =>
			Tuple.make(
				flight.id,
				boardingCodes(
					Array.filter(tickets, ticket => Array.contains(ticket.served, flight)),
					flight
				)
			)
		),
		HashMap.fromIterable
	)
	const landed = HashSet.fromIterable(
		Array.map(Array.getSomes(Array.map(tickets, Struct.get('day'))), Struct.get('id'))
	)
	const trips = pipe(
		board.sections,
		Array.filter(day => HashSet.has(landed, day.id)),
		Array.map(day => ({
			card: tripCard(tripOf(day, now), leg => ({
				actions: [],
				codes: pipe(
					codes,
					HashMap.get(leg.id),
					Option.orElse(() => Option.some(Array.empty<BoardingCode>()))
				),
				wallet: Option.none()
			})),
			past: day.past
		}))
	)
	return Option.map(Array.head(trips), first => {
		// Said beside a tick, so the time left reads as when: `In 3 days`.
		const when = first.past ? `Travelled ${first.card.lead.value}` : `In ${first.card.lead.value}`
		return {
			...first.card,
			lead: {...first.card.lead, value: Option.isSome(first.card.lead.tone) ? first.card.lead.value : when},
			legs: pipe(
				trips,
				Array.flatMap(trip => trip.card.legs),
				Array.filter(leg => HashMap.has(codes, leg.id))
			)
		} satisfies TripCard
	})
}

// What the share sheet asks once its tickets are in: the trip they became, each ticket with the text of the page each code found on it was on, in reading order. A tile's code is that code's place among them all, since the picture itself never leaves the iPhone.
export type SharedTickets = typeof SharedTickets.Type
export const SharedTickets = Schema.Array(
	Schema.Struct({
		id: ImportId,
		texts: Schema.Array(Schema.String.check(Schema.isMaxLength(20_000))).check(Schema.isMaxLength(32))
	})
)

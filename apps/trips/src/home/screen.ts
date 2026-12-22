import {Array, DateTime, Function, Number, Option, String, Struct, pipe, HashMap, HashSet, Schema, Tuple} from 'effect'

import {countOf, inZone, noneOf, spanOf} from '@deslop/components/format'
import {State} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {FlightId, ImportId} from '#flights/contract.ts'
import type {FlightList, ImportReceipt, StoredImport} from '#flights/contract.ts'
import {PLACE_WORDS, cityOf, daysBetween, travellersLine} from '#flights/shared.ts'
import {itinerary} from '#itinerary/screen.ts'
import type {Itinerary, TripDay} from '#itinerary/screen.ts'
import type {Leg} from '#itinerary/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import {bookingLine, LegActionId} from '#pass/screen.ts'
import {boardingCodes} from '#tickets/shared.ts'
import type {BoardingCode} from '#tickets/shared.ts'

const ERROR: State = 'error'
const WARNING: State = 'warning'

// What Trips says with no train yet, for a link to a trip that left, and in a ticket's place when it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	missing: 'That trip is no longer in Trips.',
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.'
} as const

export const TRIPS_SYMBOL = 'tram.fill'

// A value that can move while it is watched: as it stands, the one it replaced struck beside it, and the ink it takes.
export type Moving = {readonly tone: Option.Option<State>; readonly value: string; readonly was: Option.Option<string>}

// The value as it stands, for a surface that never shows the old one.
export function lateness(moved: Moving) {
	return {...moved, was: Option.none<string>()}
}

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
			tone: Option.liftPredicate(found.state === 'broken' ? ERROR : WARNING, () => found.state !== 'fine')
		}))
	)
	const failed = Option.liftPredicate(leg.state.text, () => leg.state.state === 'error')
	const flying = leg.mode === 'flight'
	const seat = pipe(
		leg.seats,
		Array.map(Struct.get('seat')),
		Array.getSomes,
		Array.dedupe,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty)
	)
	const facts = Array.getSomes([
		// Regional trains sell no seats: with none on the ticket, any will do. On any other train a missing seat is only one Trips could not read.
		Option.liftPredicate(
			'Any seat',
			() =>
				leg.mode === 'train' &&
				Array.contains(['R', 'RE', 'REG', 'RV'], flight.airlineCode) &&
				Option.isNone(leg.carriage) &&
				Option.isNone(seat)
		),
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
	const places = [...Option.toArray(Option.map(leg.carriage, PLACE_WORDS.coach)), ...facts]
	// Only a late clock asks for a look; an early one just reads.
	const departs = moving(
		leg,
		leg.departs,
		Option.filter(leg.departsWas, () => DateTime.isGreaterThan(leg.departsAt, flight.departs))
	)
	const arrives = moving(
		leg,
		leg.arrives,
		Option.filter(leg.arrivesWas, () => DateTime.isGreaterThan(leg.arrivesAt, flight.arrives))
	)
	return {
		arrives,
		booking: bookingLine(flight),
		// What its ticket names, large; a dash where there is nothing to name.
		cells: Array.map(
			[
				{
					// One nobody can vouch for says when it was seen.
					label: pipe(
						post,
						Option.flatMap(Struct.get('seenAt')),
						Option.match({onNone: () => leg.post, onSome: at => `${leg.post} at ${at}`})
					),
					value: Option.map(post, Struct.get('value'))
				},
				...(leg.mode === 'train' || Option.isSome(leg.carriage) ? [{label: 'Coach', value: leg.carriage}] : []),
				{label: 'Seat', value: seat}
			],
			cell => ({label: cell.label, value: Option.getOrElse(cell.value, Function.constant('–'))})
		),
		change,
		coach: leg.carriage,
		departs,
		// `2 h 19`, short enough for the line's own column.
		duration: String.replace(spanOf(DateTime.distance(leg.departsAt, leg.arrivesAt)), /(?<=h\u00A0\d+)\u00A0min$/u, ''),
		// What else the ride asks for, such as when a flight boards.
		facts: Array.join(facts, ', '),
		// It will not run: said in the platform's place, since there is none to go to.
		failed,
		from: leg.from,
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
				...Option.toArray(Option.map(seat, found => `Seat ${found}`))
			],
			', '
		),
		number: leg.number,
		past: leg.past,
		// Its coach, or when a flight boards.
		places: Array.join(places, ', '),
		post,
		seat,
		seats: leg.seats,
		symbol: leg.symbol,
		to: leg.to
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

// What the page opens with: the time left, large, the words over it, and what it leads to. A trip two days out or more counts whole days; one that broke says so in its place.
function leadOf(day: TripDay, now: DateTime.Utc) {
	const leg = legNow(day, now)
	const last = Array.lastNonEmpty(day.legs)
	const first = Array.headNonEmpty(day.journey)
	// The changes still ahead, so the last leg has none.
	const changes = Number.decrement(day.legs.length) - legIndexOf(day.journey, now)
	const count = Option.liftPredicate(countOf(changes, 'change', 'changes'), () => changes > 0)
	const none = Option.none<State>()
	if (leg.state.state === 'error') {
		return {
			label: `${leg.number} to ${leg.toCity}, ${leg.departs}`,
			note: `${leg.number} to ${leg.toCity}, ${leg.departs}`,
			noteTone: none,
			tone: Option.some<State>('error'),
			value: leg.state.text
		}
	}
	if (!day.coming || (last.past && leg.past)) {
		return {
			label: 'Travelled',
			note: `${startCity(day)} to ${last.toCity}`,
			noteTone: none,
			tone: none,
			value: dateOf(day)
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
	const date = inZone(DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: first.from.timeZone}), 'weekday')
	const leaves = later ? `${date}, leaves in` : 'Leaves in'
	return {
		label: aboard ? 'Arrives in' : leaves,
		note: Option.getOrElse(broken, () =>
			Array.join(
				[`to ${end.toCity}`, ...(later ? [date] : []), ...(later ? [] : [end.arrives]), ...Option.toArray(count)],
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

// A trip as it is shown: the time left, then every leg with the change before it, and the one it is at.
export function tripOf(day: TripDay, now: DateTime.Utc) {
	return {
		at: legNow(day, now).id,
		id: day.id,
		lead: leadOf(day, now),
		legs: Array.map(day.legs, (leg, index) => legCard(day, leg, index)),
		trouble: troubleLine(day, now)
	}
}

export type Trip = ReturnType<typeof tripOf>

// A trip as one row of the line and one stop of the iPhone's sidebar: its date, its ends and when it leaves, in the ink of what went wrong.
function dayRow(day: TripDay) {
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
		id: day.id,
		label: Array.join(
			[dateOf(day), `${from} to ${to}`, first.departs, ...Option.toArray(Option.map(alert, Struct.get('text')))],
			', '
		),
		// Quiet once it is over, every leg arrived, or nobody knows more of it.
		past: !day.coming || day.lost || Array.every(day.legs, Struct.get('past')),
		symbol: day.symbol,
		time: first.departs,
		title: `${from} – ${to}`
	}
}

// Every trip on one line in the order it is travelled. The next one always stands open under the time left, and with it the trip on show and those opened where they stand; every other is one row.
export function lineOf(board: Itinerary, options: {readonly now: DateTime.Utc; readonly opened: readonly FlightId[]}) {
	const opened = HashSet.fromIterable([
		...options.opened,
		...Option.toArray(Option.map(board.selected, Struct.get('id'))),
		...Option.toArray(Option.map(board.next, Struct.get('id')))
	])
	return Array.map(board.days, day => {
		const leads = Option.exists(board.next, next => next.id === day.id)
		const open = Array.some([day, ...day.legs], one => HashSet.has(opened, one.id))
		return {...dayRow(day), day, leads, trip: open ? Option.some(tripOf(day, options.now)) : Option.none<Trip>()}
	})
}

export type LineTrip = ReturnType<typeof lineOf>[number]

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
function tilesOf(leg: LegCard, codes: readonly BoardingCode[]) {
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

// How a ride is boarded: its codes, each with the seat it is for, or what opens its ticket where none can be read off it.
export function boarding(leg: LegCard, screen: TripsScreen) {
	const found = screen.codes(leg.id, screen.preview.codes)
	const codes = Option.getOrElse(found, Array.empty<BoardingCode>)
	return {
		codes: Array.map(codes, code => ({
			seat: pipe(
				code.traveller,
				Option.flatMap(traveller => Array.findFirst(leg.seats, seat => seat.traveller === traveller)),
				Option.flatMap(Struct.get('seat')),
				Option.orElse(() => Option.filter(leg.seat, () => codes.length === 1))
			),
			src: code.src
		})),
		opens: pipe(
			screen.actions(leg.id),
			Array.findFirst(action => String.startsWith(action.id, `${leg.id}:ticket:`)),
			Option.filter(() => Option.exists(found, Array.isReadonlyArrayEmpty)),
			Option.map(Struct.pick(['id', 'label']))
		),
		reading: Option.isNone(found)
	}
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

// The trip a share landed in, as the sheet shows it in the tickets' place: the first day each ticket is for, their own trains alone, each with its codes.
export function sharedCard(
	shares: readonly (Pick<StoredImport['result'], 'served'> &
		Pick<ImportReceipt, 'cancelled'> & {readonly texts: readonly string[]})[],
	flights: FlightList,
	now: DateTime.Utc
) {
	const board = itinerary(flights, now)
	function dayOf(legs: HashSet.HashSet<FlightId>) {
		return Array.findFirst(board.days, day => Array.some(day.legs, leg => HashSet.has(legs, leg.id)))
	}
	// Every code is told by its place among all the tickets' codes, in the order they were sent.
	const [, tickets] = Array.mapAccum(shares, 0, (before, share) => {
		const served = HashSet.fromIterable(share.served)
		return [
			before + share.texts.length,
			{
				codes: Array.map(share.texts, (text, index) => ({src: `${before + index}`, text})),
				// A ticket that cancels one train and books another shows the day it is good for.
				day: pipe(
					served,
					HashSet.difference(HashSet.fromIterable(share.cancelled)),
					dayOf,
					Option.orElse(() => dayOf(served))
				),
				served: Array.filter(flights, flight => HashSet.has(served, flight.id))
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
					flight,
					flights
				)
			)
		),
		HashMap.fromIterable
	)
	const landed = HashSet.fromIterable(
		Array.map(Array.getSomes(Array.map(tickets, Struct.get('day'))), Struct.get('id'))
	)
	const trips = pipe(
		board.days,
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
			past: !day.coming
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

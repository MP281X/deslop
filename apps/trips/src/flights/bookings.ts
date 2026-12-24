import {
	Array,
	DateTime,
	Duration,
	Equal,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Place, tripNumberOf} from './contract.ts'
import type {LocalTime} from './contract.ts'
import {SavedFlight, SavedReservation} from './saved.ts'
import {HOUR, cityOf, isBooked, localDate, printedOn, samePlace, wallTime} from './shared.ts'

const OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/u

// A time with an offset or Z stands for itself, read on the printed clock; a wall time reads in the place's zone only when it names exactly one instant there.
export function instantOf(time: LocalTime, timeZone: Option.Option<string>) {
	if (Option.isNone(String.match(time, OFFSET))) return Option.flatMap(timeZone, zone => wallTime(time, zone))
	return pipe(
		DateTime.makeZonedFromString(String.replace(time, /Z$/u, '+00:00')),
		Option.filter(at => printedOn(time, at)),
		Option.map(DateTime.toUtc)
	)
}

// A field as printed, so "abc123 " and "ABC123" are the same code.
function printed(value: Option.Option<string>) {
	return pipe(value, Option.map(String.trim), Option.map(String.toUpperCase), Option.filter(String.isNonEmpty))
}

// An e-ticket number as its digits, so "125-2345678901" and "1252345678901" are one ticket.
function ticketOf(reservation: SavedReservation) {
	return pipe(printed(reservation.ticket), Option.map(String.replaceAll(/\D/gu, '')), Option.filter(String.isNonEmpty))
}

// Whether both print the field, and the same.
function agree(left: Option.Option<string>, right: Option.Option<string>) {
	return Option.isSome(left) && Equal.equals(left, right)
}

// Whether both print the field, and not the same.
function differ(left: Option.Option<string>, right: Option.Option<string>) {
	return Option.isSome(left) && Option.isSome(right) && !Equal.equals(left, right)
}

function sameTicket(held: SavedReservation, incoming: SavedReservation) {
	return agree(ticketOf(held), ticketOf(incoming))
}

// Whether a document for a service speaks of the reservation held on it: under its code, or with nothing that contradicts it. An e-ticket stands under a new code too, though the old code's cancellation then no longer reaches it.
function speaksOf(held: SavedReservation, incoming: SavedReservation) {
	const codes = [printed(held.confirmation), printed(incoming.confirmation)] as const
	return (
		agree(...codes) ||
		(!differ(...codes) && !differ(ticketOf(held), ticketOf(incoming))) ||
		(isBooked(incoming) && sameTicket(held, incoming))
	)
}

function newer<A>(existing: Option.Option<A>, incoming: Option.Option<A>) {
	return Option.orElse(incoming, () => existing)
}

// The boarding-pass badge alone says nothing about where the seat came from.
function passSeatOf(reservation: SavedReservation) {
	return Option.filter(reservation.seat, () => Option.isSome(reservation.seatOnPass))
}

// Keep the newest seat printed on a pass, otherwise the newest seat the booking supplied; a ticket that prints a coach moves the seat with it, to whatever seat it prints there, none included, so no seat outlives its coach.
function updated(held: SavedReservation, incoming: SavedReservation) {
	const passSeat = newer(passSeatOf(held), passSeatOf(incoming))
	const moved = Option.isSome(incoming.coach)
	return SavedReservation.make({
		boardingGroup: newer(held.boardingGroup, incoming.boardingGroup),
		boardingPass: held.boardingPass || incoming.boardingPass,
		coach: newer(held.coach, incoming.coach),
		confirmation: newer(held.confirmation, incoming.confirmation),
		seat: moved ? incoming.seat : Option.orElse(passSeat, () => newer(held.seat, incoming.seat)),
		seatOnPass: moved ? Option.none() : Option.as(passSeat, true as const),
		status: incoming.status,
		ticket: newer(held.ticket, incoming.ticket)
	})
}

// What names one service: a flight number from one airport on one local date there, as the airline prints it, so BA15's two legs a day and BA801 on two evenings stay apart.
function serviceOfFlight(flight: SavedFlight) {
	if (flight.mode === 'bus') {
		const stops = Array.map([flight.from, flight.to], place => String.toUpperCase(`${cityOf(place)} · ${place.name}`))
		return `FlixBus ${DateTime.toEpochMillis(flight.departs)} ${Array.join(stops, ' → ')}`
	}
	// A flight saved before numbers were read without leading zeros still meets its other document.
	const number = tripNumberOf(flight.number)
	const origin =
		flight.mode === 'train'
			? String.toUpperCase(flight.from.name)
			: Option.getOrElse(flight.from.code, () => flight.from.name)
	return `${flight.mode} ${flight.airlineCode} ${number} ${origin} ${DateTime.formatIsoDateUtc(localDate(flight.departs, flight.from.timeZone))}`
}

function within(held: SavedFlight, incoming: SavedFlight) {
	return pipe(DateTime.distance(held.departs, incoming.departs), Duration.abs, Duration.isLessThan(Duration.days(2)))
}

// What says a segment replaces another flight within two days, as a schedule change or a missed connection moves a booking: it leaves from the same airport or lands at the same one. Under one e-ticket any airport they share will do while both are in the air at once; otherwise the two are legs of one journey, as a connection or a later rebooked leg before it is, and both stay.
function replaces(incoming: SavedFlight, held: SavedFlight) {
	if (held.mode !== incoming.mode) return false
	const crossed = samePlace(held.from, incoming.to) || samePlace(held.to, incoming.from)
	return (
		within(held, incoming) &&
		(samePlace(held.from, incoming.from) ||
			samePlace(held.to, incoming.to) ||
			(sameTicket(held.reservation, incoming.reservation) &&
				crossed &&
				DateTime.isLessThan(held.departs, incoming.arrives) &&
				DateTime.isLessThan(incoming.departs, held.arrives)))
	)
}

// A ticket's segments merge by departure, then id, so the order a document lists them in never picks which one's schedule and id a shared service keeps.
const bySegment = pipe(
	DateTime.Order,
	Order.mapInput((segment: SavedFlight) => segment.departs),
	Order.combine(Order.mapInput(Order.String, (segment: SavedFlight) => segment.id))
)

// A segment onto the saved flight of its service.
function joined(found: SavedFlight, item: SavedFlight) {
	const booked = isBooked(item.reservation)
	const known = speaksOf(found.reservation, item.reservation)
	// A cancellation changes no time or gate, and one of another booking changes nothing.
	if (!booked && !known) return found
	const fields = booked ? item : found
	// The boarding time and live data survive only while the departure stays within the hour.
	const same = pipe(DateTime.distance(fields.departs, found.departs), Duration.abs, Duration.isLessThanOrEqualTo(HOUR))
	return SavedFlight.make({
		...Struct.pick(fields, Struct.keys(SavedFlight.fields)),
		boardingAt: newer(
			Option.filter(found.boardingAt, at => same && DateTime.isLessThanOrEqualTo(at, fields.departs)),
			Option.filter(item.boardingAt, () => booked)
		),
		from: Place.make(Struct.assign(fields.from, {bay: newer(found.from.bay, fields.from.bay)})),
		id: found.id,
		live: Option.filter(
			found.live,
			() =>
				same &&
				found.airlineCode === fields.airlineCode &&
				tripNumberOf(found.number) === tripNumberOf(fields.number) &&
				Equal.equals(found.from.code, fields.from.code) &&
				Equal.equals(found.to.code, fields.to.code)
		),
		number: String.isEmpty(fields.number) ? found.number : fields.number,
		reservation: known ? updated(found.reservation, item.reservation) : item.reservation,
		to: Place.make(Struct.assign(fields.to, {bay: newer(found.to.bay, fields.to.bay)}))
	})
}

// All segments of one ticket stand together: none replaces another, as an itinerary's two flights on one route never do.
export function mergeBooking(current: readonly SavedFlight[], incoming: readonly SavedFlight[]) {
	const segments = Array.sort(incoming, bySegment)
	const services = HashSet.fromIterable(Array.map(segments, serviceOfFlight))
	// A pass for a flight saved and still booked under its code or e-ticket says nothing of the rest of the booking, as a confirmation does, so passes alone replace nothing.
	const rebooks = Array.some(
		segments,
		segment =>
			isBooked(segment.reservation) &&
			(Option.isSome(printed(segment.reservation.confirmation)) || Option.isSome(ticketOf(segment.reservation))) &&
			!(
				segment.reservation.boardingPass &&
				Array.some(
					current,
					flight =>
						isBooked(flight.reservation) &&
						serviceOfFlight(flight) === serviceOfFlight(segment) &&
						(sameTicket(flight.reservation, segment.reservation) ||
							agree(printed(flight.reservation.confirmation), printed(segment.reservation.confirmation)))
				)
			)
	)
	// The saved flights each segment replaces: those of its e-ticket, or of its reservation when their e-tickets don't differ, still booked, outside the ticket's own services. A segment replaces none while another flight of the reservation near this ticket stands beside every segment, as the way there does beside a pass for the way back.
	const claims = pipe(
		segments,
		Array.flatMap(segment => {
			const held = Array.filter(
				current,
				flight =>
					rebooks &&
					isBooked(segment.reservation) &&
					isBooked(flight.reservation) &&
					!HashSet.has(services, serviceOfFlight(flight)) &&
					(sameTicket(flight.reservation, segment.reservation) ||
						(agree(printed(flight.reservation.confirmation), printed(segment.reservation.confirmation)) &&
							!differ(ticketOf(flight.reservation), ticketOf(segment.reservation))))
			)
			if (
				Array.some(
					held,
					flight =>
						Array.some(segments, next => within(flight, next)) && !Array.some(segments, next => replaces(next, flight))
				)
			) {
				return []
			}
			return pipe(
				held,
				Array.filter(flight => replaces(segment, flight)),
				Array.map(flight => ({
					flight,
					// How many of its airports the segment shares in the same role, none for a leg merely in the air at once.
					route: Array.countBy(
						[samePlace(flight.from, segment.from), samePlace(flight.to, segment.to)],
						Function.identity
					),
					segment
				}))
			)
		}),
		// A flight two segments could replace goes with the one closer to its route, then the earlier one.
		Array.sortWith(Struct.get('route'), Order.flip(Order.Number)),
		Array.dedupeWith((one, other) => one.flight.id === other.flight.id)
	)
	const leaving = HashSet.fromIterable(Array.map(claims, claim => claim.flight.id))
	// A segment replacing several flights takes the codes of the closest one.
	const replaced = HashMap.fromIterable(
		Array.map(Array.reverse(claims), claim => Tuple.make(claim.segment.id, claim.flight))
	)
	const held = Array.filter(current, flight => !HashSet.has(leaving, flight.id))
	// A service's tickets join its first saved flight, so a second saved row of it keeps its files.
	const saved = HashMap.fromIterable(
		Array.map(Array.reverse(held), flight => Tuple.make(serviceOfFlight(flight), flight))
	)
	const [merged, changes] = Array.mapAccum(segments, saved, (flights, segment) => {
		const service = serviceOfFlight(segment)
		const cancelled = !isBooked(segment.reservation)
		const found = HashMap.get(flights, service)
		const next = pipe(
			found,
			Option.map(flight => joined(flight, segment)),
			// A flight of its own, unless a cancellation finds none to cancel. The codes of the flight it replaces come along, its seat and pass do not.
			Option.orElse(() =>
				cancelled
					? Option.none()
					: pipe(
							HashMap.get(replaced, segment.id),
							Option.map(old =>
								SavedReservation.make({
									...Struct.pick(old.reservation, ['confirmation', 'status', 'ticket']),
									boardingPass: false,
									seatOnPass: Option.none()
								})
							),
							Option.map(codes =>
								SavedFlight.make({
									...Struct.pick(segment, Struct.keys(SavedFlight.fields)),
									reservation: updated(codes, segment.reservation)
								})
							),
							Option.orElseSome(() => segment)
						)
			)
		)
		return Tuple.make(
			HashMap.modifyAt(flights, service, () => next),
			{
				cancelled,
				id: Option.match(next, {onNone: () => segment.id, onSome: Struct.get('id')}),
				matched: !cancelled || Option.exists(found, flight => speaksOf(flight.reservation, segment.reservation))
			}
		)
	})
	const matched = Array.filter(changes, Struct.get('matched'))
	return {
		cancelled: pipe(matched, Array.filter(Struct.get('cancelled')), Array.map(Struct.get('id'))),
		flights: [
			...Array.map(held, flight =>
				pipe(
					HashMap.get(merged, serviceOfFlight(flight)),
					Option.filter(found => found.id === flight.id),
					Option.getOrElse(() => flight)
				)
			),
			...pipe(
				segments,
				Array.map(serviceOfFlight),
				Array.dedupe,
				Array.filter(service => !HashMap.has(saved, service)),
				Array.map(service => HashMap.get(merged, service)),
				Array.getSomes
			)
		],
		touched: Array.map(matched, Struct.get('id')),
		unmatchedCancellations: changes.length - matched.length
	}
}

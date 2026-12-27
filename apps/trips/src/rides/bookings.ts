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

import {Ride, Place, Reservation, tripNumberOf} from './contract.ts'
import type {LocalTime} from './contract.ts'
import {HOUR, byBooked, cityOf, isBooked, localDate, printedOn, samePlace, wallTime} from './shared.ts'

import {providerOf} from '#tracking/status.ts'

const OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/u

// A time with an offset or Z stands for itself, read on the printed clock; a wall time reads in the place's zone only when it names exactly one instant there.
export function instantOf(time: LocalTime, timeZone: string) {
	if (Option.isNone(String.match(time, OFFSET))) return wallTime(time, timeZone)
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
function ticketOf(reservation: Reservation) {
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

function sameTicket(held: Reservation, incoming: Reservation) {
	return agree(ticketOf(held), ticketOf(incoming))
}

function namesBooking(held: Reservation, incoming: Reservation) {
	return sameTicket(held, incoming) || agree(printed(held.confirmation), printed(incoming.confirmation))
}

// Whether a document for a service speaks of the reservation held on it: under its code, or with nothing that contradicts it. An e-ticket stands under a new code too, though the old code's cancellation then no longer reaches it.
function speaksOf(held: Reservation, incoming: Reservation) {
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
function passSeatOf(reservation: Reservation) {
	return Option.filter(reservation.seat, () => Option.isSome(reservation.seatOnPass))
}

// Keep the newest seat printed on a pass, otherwise the newest seat the booking supplied; a ticket that prints a coach moves the seat with it, to whatever seat it prints there, none included, so no seat outlives its coach.
function updated(held: Reservation, incoming: Reservation) {
	const passSeat = newer(passSeatOf(held), passSeatOf(incoming))
	const moved = Option.isSome(incoming.coach)
	return Reservation.make({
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
function serviceOfRide(ride: Ride) {
	if (ride.mode === 'bus') {
		const stops = Array.map([ride.from, ride.to], place => String.toUpperCase(`${cityOf(place)} · ${place.name}`))
		return `FlixBus ${DateTime.toEpochMillis(ride.departs)} ${Array.join(stops, ' → ')}`
	}
	// A ride saved before numbers were read without leading zeros still meets its other document.
	const number = tripNumberOf(ride.number)
	const origin =
		ride.mode === 'train' ? String.toUpperCase(ride.from.name) : Option.getOrElse(ride.from.code, () => ride.from.name)
	return `${ride.mode} ${ride.airlineCode} ${number} ${origin} ${DateTime.formatIsoDateUtc(localDate(ride.departs, ride.from.timeZone))}`
}

function within(held: Ride, incoming: Ride) {
	return pipe(DateTime.distance(held.departs, incoming.departs), Duration.abs, Duration.isLessThan(Duration.days(2)))
}

// What says a segment replaces another ride within two days, as a schedule change or a missed connection moves a booking: it leaves from the same airport or lands at the same one. Under one e-ticket any airport they share will do while both are in the air at once; otherwise the two are legs of one journey, as a connection or a later rebooked leg before it is, and both stay.
function replaces(incoming: Ride, held: Ride) {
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

// A segment onto the saved ride of its service.
function joined(found: Ride, item: Ride, options: {known: boolean}) {
	const booked = isBooked(item.reservation)

	// A cancellation changes no time or gate, and one of another booking changes nothing.
	if (!booked && !options.known) return found
	const fields = booked ? item : found
	// The boarding time and live data survive only while the departure stays within the hour.
	const same = pipe(DateTime.distance(fields.departs, found.departs), Duration.abs, Duration.isLessThanOrEqualTo(HOUR))
	return Ride.make(
		Struct.assign(fields, {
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
					providerOf(found) === providerOf(fields) &&
					Equal.equals(found.to.code, fields.to.code) &&
					// A station has no code, but no train reaches two stops at one minute.
					(fields.mode !== 'train' || Equal.equals(found.arrives, fields.arrives))
			),
			number: String.isEmpty(fields.number) ? found.number : fields.number,
			reservation: options.known ? updated(found.reservation, item.reservation) : item.reservation,
			to: Place.make(Struct.assign(fields.to, {bay: newer(found.to.bay, fields.to.bay)}))
		})
	)
}

// All segments of one ticket stand together: none replaces another, as an itinerary's two rides on one route never do.
export function mergeBooking(current: readonly Ride[], incoming: readonly Ride[]) {
	// Sorted, so the order a document lists them in never picks which one's schedule and id a shared service keeps.
	const segments = Array.sort(incoming, byBooked)
	const services = HashSet.fromIterable(Array.map(segments, serviceOfRide))
	// A pass for a ride saved and still booked under its code or e-ticket says nothing of the rest of the booking, as a confirmation does, so passes alone replace nothing.
	const rebooks = Array.some(
		segments,
		segment =>
			isBooked(segment.reservation) &&
			(Option.isSome(printed(segment.reservation.confirmation)) || Option.isSome(ticketOf(segment.reservation))) &&
			!(
				segment.reservation.boardingPass &&
				Array.some(
					current,
					ride =>
						isBooked(ride.reservation) &&
						serviceOfRide(ride) === serviceOfRide(segment) &&
						namesBooking(ride.reservation, segment.reservation)
				)
			)
	)
	// The saved rides each segment replaces: those of its e-ticket, or of its reservation when their e-tickets don't differ, still booked, outside the ticket's own services. A segment replaces none while another ride of the reservation near this ticket stands beside every segment, as the way there does beside a pass for the way back.
	const claims = pipe(
		segments,
		Array.flatMap(segment => {
			const held = Array.filter(
				current,
				ride =>
					rebooks &&
					isBooked(segment.reservation) &&
					isBooked(ride.reservation) &&
					!HashSet.has(services, serviceOfRide(ride)) &&
					(sameTicket(ride.reservation, segment.reservation) ||
						(agree(printed(ride.reservation.confirmation), printed(segment.reservation.confirmation)) &&
							!differ(ticketOf(ride.reservation), ticketOf(segment.reservation))))
			)
			if (
				Array.some(
					held,
					ride =>
						Array.some(segments, next => within(ride, next)) && !Array.some(segments, next => replaces(next, ride))
				)
			) {
				return []
			}
			return pipe(
				held,
				Array.filter(ride => replaces(segment, ride)),
				Array.map(ride => ({
					ride,
					// How many of its airports the segment shares in the same role, none for a leg merely in the air at once.
					route: Array.countBy([samePlace(ride.from, segment.from), samePlace(ride.to, segment.to)], Function.identity),
					segment
				}))
			)
		}),
		// A ride two segments could replace goes with the one closer to its route, then the earlier one.
		Array.sortWith(Struct.get('route'), Order.flip(Order.Number)),
		Array.dedupeWith((one, other) => one.ride.id === other.ride.id)
	)
	const leaving = HashSet.fromIterable(Array.map(claims, claim => claim.ride.id))
	// A segment replacing several rides takes the codes of the closest one.
	const replaced = HashMap.fromIterable(
		Array.map(Array.reverse(claims), claim => Tuple.make(claim.segment.id, claim.ride))
	)
	const held = Array.filter(current, ride => !HashSet.has(leaving, ride.id))
	// A service's tickets join its first saved ride, so a second saved row of it keeps its files.
	const saved = HashMap.fromIterable(Array.map(Array.reverse(held), ride => Tuple.make(serviceOfRide(ride), ride)))
	// A share can name several bookings for one service. If it explicitly
	// names the one already held, another passenger's code cannot replace it.
	const named = pipe(
		segments,
		Array.filter(
			segment =>
				isBooked(segment.reservation) &&
				pipe(
					saved,
					HashMap.get(serviceOfRide(segment)),
					Option.exists(ride => namesBooking(ride.reservation, segment.reservation))
				)
		),
		Array.map(serviceOfRide),
		HashSet.fromIterable
	)
	const [merged, changes] = Array.mapAccum(segments, saved, (rides, segment) => {
		const service = serviceOfRide(segment)
		const cancelled = !isBooked(segment.reservation)
		const prior = HashMap.get(rides, service)
		const known = Option.exists(prior, ride => speaksOf(ride.reservation, segment.reservation))
		if (!known && HashSet.has(named, service)) {
			return Tuple.make(rides, {detached: Option.none<Ride['id']>(), touched: Option.none<Ride['id']>()})
		}
		const next = pipe(
			prior,
			Option.map(ride => joined(ride, segment, {known})),
			// A ride of its own, unless a cancellation finds none to cancel. The codes of the ride it replaces come along, its seat and pass do not.
			Option.orElse(() =>
				cancelled
					? Option.none()
					: pipe(
							HashMap.get(replaced, segment.id),
							Option.map(old =>
								Reservation.make({
									...Struct.pick(old.reservation, ['confirmation', 'status', 'ticket']),
									boardingPass: false
								})
							),
							Option.map(codes =>
								Ride.make(Struct.assign(segment, {reservation: updated(codes, segment.reservation)}))
							),
							Option.orElseSome(() => segment)
						)
			)
		)
		return Tuple.make(
			HashMap.modifyAt(rides, service, () => next),
			{
				// A service keeps its id through a change of reservation, but not the old reservation's files.
				detached: pipe(
					prior,
					Option.filter(() => !cancelled && !known),
					Option.map(Struct.get('id'))
				),
				touched: pipe(
					next,
					Option.filter(() => !cancelled || known),
					Option.map(Struct.get('id'))
				)
			}
		)
	})
	return {
		detached: Array.getSomes(Array.map(changes, Struct.get('detached'))),
		rides: [
			...Array.map(held, ride =>
				pipe(
					HashMap.get(merged, serviceOfRide(ride)),
					Option.filter(found => found.id === ride.id),
					Option.getOrElse(() => ride)
				)
			),
			...pipe(
				segments,
				Array.map(serviceOfRide),
				Array.dedupe,
				Array.filter(service => !HashMap.has(saved, service)),
				Array.map(service => HashMap.get(merged, service)),
				Array.getSomes
			)
		],
		touched: Array.getSomes(Array.map(changes, Struct.get('touched')))
	}
}

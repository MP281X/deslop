import {Array, DateTime, Duration, Equal, Function, HashSet, Option, Order, Result, String, Struct, pipe} from 'effect'

import {tripNumberOf} from './contract.ts'
import type {Flight, LocalTime} from './contract.ts'
import {SavedFlight} from './saved.ts'
import type {SavedTraveller} from './saved.ts'
import {printed, ticketOf, nameOf, newer, leaversOf, seatTicket} from './seating.ts'
import type {Leaver} from './seating.ts'
import {HOUR, cityOf, isBooked, localDate, samePlace} from './shared.ts'

const OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/u

// A time with an offset or Z stands for itself; a wall time the place never shows, such as 30 February or 02:30 as summer time begins, reads as nothing rather than as another moment.
export function instantOf(time: LocalTime, timeZone: Option.Option<string>) {
	return pipe(
		Option.isSome(String.match(time, OFFSET))
			? DateTime.makeZonedFromString(String.replace(time, /Z$/u, '+00:00'))
			: Option.flatMap(timeZone, zone => DateTime.makeZoned(time, {adjustForTimeZone: true, timeZone: zone})),
		Option.filter(at => {
			const parts = DateTime.toParts(at)
			return (
				`${parts.year}${pipe(
					[parts.month, parts.day, parts.hour, parts.minute],
					Array.map(part => String.padStart(`${part}`, 2, '0')),
					Array.join('')
				)}` === pipe(time, String.slice(0, 16), String.replaceAll(/\D/gu, ''))
			)
		}),
		Option.map(DateTime.toUtc)
	)
}

function withTravellers(flight: SavedFlight, travellers: readonly SavedTraveller[]) {
	return SavedFlight.make({...Struct.pick(flight, Struct.keys(SavedFlight.fields)), travellers})
}

// What names one service: a flight number from one airport on one local date there, as the airline prints it, so BA15's two legs a day and BA801 on two evenings stay apart.
export type Service = {
	readonly airlineCode: string
	readonly departs: DateTime.Utc
	readonly number: string
	readonly origin: string
	readonly timeZone: string
}

// One key per service, read alike when a ticket is saved and when old rows are joined.
export function serviceOf(service: Service) {
	return `${service.airlineCode} ${service.number} ${service.origin} ${DateTime.formatIsoDateUtc(localDate(service.departs, service.timeZone))}`
}

function serviceOfFlight(flight: SavedFlight) {
	if (flight.mode === 'bus') {
		const stops = Array.map([flight.from, flight.to], place => String.toUpperCase(`${cityOf(place)} · ${place.name}`))
		return `FlixBus ${DateTime.toEpochMillis(flight.departs)} ${Array.join(stops, ' → ')}`
	}
	return `${flight.mode} ${serviceOf({
		airlineCode: flight.airlineCode,
		departs: flight.departs,
		// A flight saved before numbers were read without leading zeros still meets its other document.
		number: tripNumberOf(flight.number),
		origin:
			flight.mode === 'train'
				? String.toUpperCase(flight.from.name)
				: Option.getOrElse(flight.from.code, () => flight.from.name),
		timeZone: flight.from.timeZone
	})}`
}

// A flight and the travellers a segment would take off it.
type Held = {readonly flight: SavedFlight; readonly leavers: readonly Leaver[]}

function within(held: SavedFlight, incoming: SavedFlight) {
	return pipe(DateTime.distance(held.departs, incoming.departs), Duration.abs, Duration.isLessThan(Duration.days(2)))
}

// What says a segment replaces another flight within two days, as a schedule change or a missed connection moves a traveller: it leaves from the same airport or lands at the same one. For a traveller one e-ticket identifies, any airport they share will do while both are in the air at once; otherwise the two are legs of one journey, as a connection or a later rebooked leg before it is, and both stay.
function replaces(incoming: SavedFlight, held: SavedFlight, options: {readonly identified: boolean}) {
	if (held.mode !== incoming.mode) return false
	const crossed = samePlace(held.from, incoming.to) || samePlace(held.to, incoming.from)
	return (
		within(held, incoming) &&
		(samePlace(held.from, incoming.from) ||
			samePlace(held.to, incoming.to) ||
			(options.identified &&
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

// A saved traveller a segment takes over: their flight and place there among the saved flights, and how many of that flight's airports the segment shares in the same role, none for a leg merely in the air at once at an airport they share.
type Claim = {
	readonly flight: number
	readonly identified: boolean
	readonly index: number
	readonly route: number
	readonly segment: number
}

// A traveller two segments could take goes with the one closer to their flight's route, then the earlier one.
const byClaim = Order.combine(
	Order.flip(Order.mapInput(Order.Number, (claim: Claim) => claim.route)),
	Order.mapInput(Order.Number, (claim: Claim) => claim.segment)
)

// All segments of one ticket stand together: none replaces another, as an itinerary's two flights on one route never do.
export function mergeBooking(current: readonly SavedFlight[], incoming: readonly SavedFlight[]) {
	const segments = Array.sort(incoming, bySegment)
	const services = Array.map(segments, serviceOfFlight)
	// Whom each segment takes off the saved flights, all read from them as saved, so no segment's turn changes whom another inherits. A saved place in `resolved` already goes to a segment that names its traveller, so it holds no one back.
	function claimsOf(resolved: HashSet.HashSet<string>) {
		return Array.flatMap(segments, (item, segment) => {
			// Repeated reads of the same traveller on a rebooking count once, regardless of seat.
			const movers = pipe(
				item.travellers,
				Array.filter(isBooked),
				Array.dedupeWith(
					(left, right) =>
						Equal.equals(ticketOf(left), ticketOf(right)) &&
						Equal.equals(nameOf(left), nameOf(right)) &&
						Equal.equals(printed(left.confirmation), printed(right.confirmation))
				)
			)
			// The travellers a segment takes off each flight, by their places there: those it names or its whole reservation, still booked, from the flights it replaces outside the ticket's own.
			const heldFlights = Array.map(current, flight => {
				if (Array.contains(services, serviceOfFlight(flight))) return {flight, leavers: Array.empty<Leaver>()}
				return {flight, leavers: leaversOf(flight.travellers, movers)} satisfies Held
			})
			// A traveller can move only when every segment of this ticket that overlaps a held flight permits the replacement.
			const blocked = HashSet.fromIterable(
				Array.flatMap(heldFlights, (other, flight) => {
					if (!Array.some(segments, next => within(other.flight, next))) return []
					const identified = Array.some(segments, next => replaces(next, other.flight, {identified: true}))
					const anonymous = Array.some(segments, next => replaces(next, other.flight, {identified: false}))
					return pipe(
						other.leavers,
						Array.filter(
							leaver =>
								!HashSet.has(resolved, `${flight}:${leaver.index}`) && !(anonymous || (leaver.identified && identified))
						),
						Array.map(leaver => leaver.mover)
					)
				})
			)
			return Array.flatMap(heldFlights, (other, flight) =>
				pipe(
					other.leavers,
					Array.filter(
						leaver =>
							!HashSet.has(blocked, leaver.mover) && replaces(item, other.flight, {identified: leaver.identified})
					),
					Array.map(
						leaver =>
							({
								flight,
								identified: leaver.identified,
								index: leaver.index,
								route: Array.countBy(
									[samePlace(other.flight.from, item.from), samePlace(other.flight.to, item.to)],
									Function.identity
								),
								segment
							}) satisfies Claim
					)
				)
			)
		})
	}
	// Named travellers settle first: the places they leave cannot then hold back a segment that takes a whole reservation.
	const claims = claimsOf(
		HashSet.fromIterable(
			pipe(
				claimsOf(HashSet.empty()),
				Array.filter(claim => claim.identified),
				Array.map(claim => `${claim.flight}:${claim.index}`)
			)
		)
	)
	const taken = Array.filter(claims, claim =>
		Array.every(
			claims,
			other => other.flight !== claim.flight || other.index !== claim.index || byClaim(claim, other) <= 0
		)
	)
	// The segment a saved traveller leaves their flight for, if any.
	function takerOf(flight: number, index: number) {
		return pipe(
			taken,
			Array.findFirst(claim => claim.flight === flight && claim.index === index),
			Option.map(claim => claim.segment)
		)
	}
	// The saved flights without the travellers leaving them, or nothing once nobody is left on one.
	const kept = Array.filterMap(current, (flight, at) => {
		const left = Array.filter(flight.travellers, (_, index) => Option.isNone(takerOf(at, index)))
		if (left.length === flight.travellers.length) return Result.succeed(flight)
		return Array.isReadonlyArrayNonEmpty(left) ? Result.succeed(withTravellers(flight, left)) : Result.failVoid
	})
	return Array.reduce(
		segments,
		{
			cancelled: Array.empty<Flight['id']>(),
			flights: kept,
			touched: Array.empty<Flight['id']>(),
			unmatchedCancellations: 0
		},
		(merge, item, segment) => {
			const arrivals = Array.map(current, (flight, at) =>
				pipe(
					flight.travellers,
					Array.filter((_, index) => Equal.equals(takerOf(at, index), Option.some(segment))),
					Array.map(traveller => ({
						...traveller,
						boardingGroup: Option.none(),
						boardingPass: false,
						seat: Option.none(),
						seatOnPass: Option.none()
					}))
				)
			)
			const target = Array.findFirst(merge.flights, held => serviceOfFlight(held) === serviceOfFlight(item))
			// Those arriving join one flight at a time, so a traveller leaving two flights a ticket replaces, as a missed connection's, arrives once; the ticket then updates whom it names.
			const seating = seatTicket(
				Array.reduce(
					arrivals,
					Option.match(target, {onNone: Array.empty<SavedTraveller>, onSome: flight => flight.travellers}),
					(soFar, arriving) => seatTicket(soFar, arriving).travellers
				),
				item.travellers
			)
			// A ticket reads only for its own travellers, so a cancellation changes no time or gate another traveller's ticket gave; the boarding time and live data survive only while the departure stays within the hour.
			const merged = Option.match(target, {
				onNone: () => withTravellers(item, seating.travellers),
				onSome: found => {
					if (!Array.some(item.travellers, isBooked) && seating.matchedCancellations === 0) return found

					const booked = Array.some(item.travellers, isBooked)
					const fields = booked ? item : found
					const same = pipe(
						DateTime.distance(fields.departs, found.departs),
						Duration.abs,
						Duration.isLessThanOrEqualTo(HOUR)
					)
					return SavedFlight.make({
						...Struct.pick(fields, Struct.keys(SavedFlight.fields)),
						boardingAt: newer(
							Option.filter(found.boardingAt, at => same && DateTime.isLessThanOrEqualTo(at, fields.departs)),
							Option.filter(item.boardingAt, () => booked)
						),
						from: {...fields.from, bay: newer(found.from.bay, fields.from.bay)},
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
						number: fields.number === '' ? found.number : fields.number,
						to: {...fields.to, bay: newer(found.to.bay, fields.to.bay)},
						travellers: seating.travellers
					})
				}
			})
			// Only the flight the segment joined changes, so a second saved row of one service keeps its travellers and files.
			const rest = Array.map(merge.flights, flight => (Option.contains(target, flight) ? merged : flight))
			const next = {
				cancelled: seating.matchedCancellations > 0,
				flights: Option.isNone(target) && Array.isReadonlyArrayNonEmpty(merged.travellers) ? [...rest, merged] : rest,
				id: merged.id,
				touched: Array.some(item.travellers, isBooked) || seating.matchedCancellations > 0,
				unmatchedCancellations: Array.countBy(item.travellers, entry => !isBooked(entry)) - seating.matchedCancellations
			}
			return {
				cancelled: Array.appendAll(
					merge.cancelled,
					Option.toArray(Option.liftPredicate(next.id, () => next.cancelled))
				),
				flights: next.flights,
				touched: Array.appendAll(merge.touched, Option.toArray(Option.liftPredicate(next.id, () => next.touched))),
				unmatchedCancellations: merge.unmatchedCancellations + next.unmatchedCancellations
			}
		}
	)
}

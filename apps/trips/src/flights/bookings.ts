import {Array, DateTime, Duration, Equal, HashSet, Option, Order, Result, String, Struct, pipe} from 'effect'

import type {Flight, LocalTime} from './contract.ts'
import {SavedFlight} from './saved.ts'
import type {SavedTraveller} from './saved.ts'
import {printed, ticketOf, nameOf, newer, agree, leaversOf, among, seatTicket} from './seating.ts'
import type {Leaver} from './seating.ts'
import {HOUR, isBooked, localDate} from './shared.ts'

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
	return serviceOf({
		airlineCode: flight.airlineCode,
		departs: flight.departs,
		number: flight.number,
		origin: Option.getOrElse(flight.from.code, () => flight.from.name),
		timeZone: flight.from.timeZone
	})
}

function sameService(existing: SavedFlight, incoming: SavedFlight) {
	return serviceOfFlight(existing) === serviceOfFlight(incoming)
}

// A flight and the travellers a segment would take off it.
type Held = {readonly flight: SavedFlight; readonly leavers: readonly Leaver[]}

function within(held: SavedFlight, incoming: SavedFlight) {
	return pipe(DateTime.distance(held.departs, incoming.departs), Duration.abs, Duration.isLessThan(Duration.days(2)))
}

// What says a segment replaces another flight within two days, as a schedule change or a missed connection moves a traveller: it leaves from the same airport or lands at the same one. For a traveller one e-ticket identifies, any airport they share will do while both are in the air at once; otherwise the two are legs of one journey, as a connection or a later rebooked leg before it is, and both stay.
function replaces(incoming: SavedFlight, held: SavedFlight, options: {readonly identified: boolean}) {
	const crossed = agree(held.from.code, incoming.to.code) || agree(held.to.code, incoming.from.code)
	return (
		within(held, incoming) &&
		(agree(held.from.code, incoming.from.code) ||
			agree(held.to.code, incoming.to.code) ||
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

// All segments of one ticket stand together: none replaces another, as an itinerary's two flights on one route never do.
export function mergeBooking(current: readonly SavedFlight[], incoming: readonly SavedFlight[]) {
	return pipe(
		incoming,
		Array.sort(bySegment),
		Array.reduce(
			{
				cancelled: Array.empty<Flight['id']>(),
				flights: current,
				touched: Array.empty<Flight['id']>(),
				unmatchedCancellations: 0
			},
			(merge, item) => {
				const services = Array.map(incoming, serviceOfFlight)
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
				const heldFlights = Array.map(merge.flights, flight => {
					if (Array.contains(services, serviceOfFlight(flight))) return {flight, leavers: Array.empty<Leaver>()}
					return {flight, leavers: leaversOf(flight.travellers, movers)} satisfies Held
				})
				// A traveller can move only when every segment of this ticket that overlaps a held flight permits the replacement.
				const blocked = HashSet.fromIterable(
					Array.flatMap(heldFlights, other => {
						if (!Array.some(incoming, segment => within(other.flight, segment))) return []
						const identified = Array.some(incoming, segment => replaces(segment, other.flight, {identified: true}))
						const anonymous = Array.some(incoming, segment => replaces(segment, other.flight, {identified: false}))
						return pipe(
							other.leavers,
							Array.filter(leaver => !(anonymous || (leaver.identified && identified))),
							Array.map(leaver => leaver.mover)
						)
					})
				)

				const leaving = Array.map(
					heldFlights,
					other =>
						({
							...other,
							leavers: Array.filter(
								other.leavers,
								leaver =>
									!HashSet.has(blocked, leaver.mover) && replaces(item, other.flight, {identified: leaver.identified})
							)
						}) satisfies Held
				)
				const arrivals = Array.map(leaving, other =>
					pipe(
						other.flight.travellers,
						Array.filter((_, index) => among(other.leavers)(index)),
						Array.map(traveller => ({
							...traveller,
							boardingGroup: Option.none(),
							boardingPass: false,
							seat: Option.none(),
							seatOnPass: Option.none()
						}))
					)
				)
				const target = Array.findFirst(merge.flights, held => sameService(held, item))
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
							id: found.id,
							live: Option.filter(
								found.live,
								() =>
									same &&
									found.airlineCode === fields.airlineCode &&
									found.number === fields.number &&
									Equal.equals(found.from.code, fields.from.code) &&
									Equal.equals(found.to.code, fields.to.code)
							),
							travellers: seating.travellers
						})
					}
				})
				// A flight without the travellers leaving it, or nothing once nobody is left on it.
				const rest = Array.filterMap(leaving, other => {
					if (sameService(other.flight, item)) return Result.succeed(merged)
					if (Array.isReadonlyArrayEmpty(other.leavers)) return Result.succeed(other.flight)
					return pipe(
						Array.filter(other.flight.travellers, (_, index) => !among(other.leavers)(index)),
						Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
						Option.match({
							onNone: () => Result.failVoid,
							onSome: left => Result.succeed(withTravellers(other.flight, left))
						})
					)
				})
				const next = {
					cancelled: seating.matchedCancellations > 0,
					flights: Option.isNone(target) && Array.isReadonlyArrayNonEmpty(merged.travellers) ? [...rest, merged] : rest,
					id: merged.id,
					touched: Array.some(item.travellers, isBooked) || seating.matchedCancellations > 0,
					unmatchedCancellations:
						Array.countBy(item.travellers, entry => !isBooked(entry)) - seating.matchedCancellations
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
	)
}

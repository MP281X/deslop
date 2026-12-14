import type {Record} from 'effect'
import {Number, Array, DateTime, Duration, Function, HashSet, Option, Predicate, String, Struct, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'

import {dateOf} from '#connections/shared.ts'
import type {DocumentId, Flight, FlightDocument, FlightList, FlightPhase} from '#flights/contract.ts'
import {
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	cityOf,
	departureOf,
	mapsLink,
	gateAt,
	labelled,
	lastKnownGate,
	line,
	reported,
	postOf,
	titleOf,
	placeLabel,
	travellersLine
} from '#flights/shared.ts'
import {positionOf, changeLine, endpoint, travelTime, legKind, placesOf} from '#itinerary/screen.ts'
import {boardingPost, changeWords, departureTimes, inSpan, troubleOf} from '#itinerary/shared.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {boardsAt, delayOf, divertedOf, stepOf} from '#journey/shared.ts'

const PASS_PHASES: Partial<Record.ReadonlyRecord<FlightPhase, string>> = {
	airborne: 'In the air',
	boarding: 'Boarding',
	taxiing: 'Taxiing'
}

// A train has no boarding or taxiing: it waits at its platform, then the traveller is on it.
const TRAIN_PHASES: Partial<Record.ReadonlyRecord<FlightPhase, string>> = {airborne: 'On the train'}

export type BoardingPass = ReturnType<typeof boardingPass>

// A line of the pass under its hero: its name, a quiet line under it, its time or seat, and colour when something is wrong with it.
export type PassRow = {
	readonly id: string
	readonly name: string
	readonly status: Option.Option<ProblemStatus>
	readonly subtitle: string
	readonly value: Option.Option<string>
}

// A fact the pass knows, none when it does not.
function fact(label: string, value: Option.Option<string>) {
	return Option.map(value, found => ({label, value: found}))
}

// What the pass counts down to next on the phone's clock: boarding when the pass prints it, the departure, then the arrival; none once it arrived or will not go.
function countdownOf(flight: Flight, now: DateTime.Utc, options: {readonly ground: boolean}) {
	return pipe(
		Array.findFirst(
			[
				...pipe(
					flight.boardingAt,
					Option.filter(() => !options.ground),
					Option.as({at: boardsAt(flight), words: 'Boarding'}),
					Option.toArray
				),
				{at: departureOf(flight), words: 'Departs'},
				{at: arrivalOf(flight), words: options.ground ? 'Arrives' : 'Lands'}
			],
			step => DateTime.isGreaterThan(step.at, now)
		),
		Option.filter(() => !cancelledOf(flight) && !divertedOf(flight)),
		Option.map(step => `${step.words} ${inSpan(DateTime.distance(now, step.at))}`)
	)
}

function statusOf(flight: Flight, now: DateTime.Utc) {
	const ground = flight.mode !== 'flight'
	if (Option.isNone(reported(flight, now))) return {problem: undefined, text: 'Scheduled'}
	const phase = stepOf([flight], now).phase
	if (phase === 'landed') return {problem: undefined, text: ground ? 'Arrived' : 'Landed'}
	const state = Option.fromUndefinedOr((ground ? TRAIN_PHASES : PASS_PHASES)[phase])
	const minutes = delayOf(flight)
	const change = pipe(
		gateAt(flight, now).previous,
		Option.filter(() => phase === 'gate' || phase === 'boarding'),
		Option.map(old => `${postOf(flight)} changed from ${old}`)
	)
	if (minutes >= 5 || Option.isSome(change)) {
		return {
			problem: 'warning' as const,
			text: line([change, state, Option.liftPredicate(`Delayed ${minutes} min`, () => minutes >= 5)])
		}
	}
	return {problem: undefined, text: Option.getOrElse(state, Function.constant('On time'))}
}

// Only airports come from a directory with verified coordinates. A station name alone is ambiguous.
function transferPoint(inbound: Flight, next: Flight, now: DateTime.Utc) {
	const airport = next.mode === 'flight' ? next.from : inbound.to
	const latitude = Option.getOrUndefined(airport.latitude)
	const longitude = Option.getOrUndefined(airport.longitude)
	if (
		Predicate.isUndefined(latitude) ||
		Predicate.isUndefined(longitude) ||
		(latitude === 0 && longitude === 0) ||
		Math.abs(latitude) > 90 ||
		Math.abs(longitude) > 180 ||
		divertedOf(inbound) ||
		divertedOf(next) ||
		cancelledOf(inbound) ||
		cancelledOf(next) ||
		!DateTime.isLessThan(now, departureOf(next)) ||
		!DateTime.between(now, {
			maximum: DateTime.addDuration(arrivalOf(inbound), Duration.hours(1)),
			minimum: DateTime.subtractDuration(arrivalOf(inbound), Duration.hours(1))
		})
	) {
		return Option.none<{latitude: number; longitude: number; name: string}>()
	}
	return Option.some({latitude, longitude, name: airport.name})
}

export function boardingPass(
	flight: Flight,
	flights: FlightList,
	now: DateTime.Utc,
	options: {
		// Whether the board is live; a saved one, or one kept through an outage, names its gate as last known with when it was checked.
		readonly current?: boolean
		readonly documents?: readonly FlightDocument[]
		// The tickets kept on this device, which open with no connection.
		readonly saved?: readonly DocumentId[]
	} = {}
) {
	const current = options.current ?? true
	const gate = gateAt(flight, now)
	const lastGate = lastKnownGate(flight, now, {current})
	const saved = HashSet.fromIterable(options.saved ?? [])
	const ground = flight.mode !== 'flight'
	const position = positionOf(flight, flights)
	const stops = pipe(flight.live, Option.flatMap(Struct.get('stops')), Option.getOrElse(Array.empty))
	// The gate row already dates the report. Keep the booked status visible without claiming a saved flight is on time.

	const problem =
		Option.isSome(lastGate) && Option.exists(flight.live, live => live.state === 'scheduled')
			? Option.some({reason: 'Scheduled', status: 'warning' as const})
			: troubleOf(flight, now)
	const several = flight.travellers.length > 1
	const places = placesOf(flight)
	// Boarding is the printed time moved by any delay. A train has none of its own.
	const known = Array.getSomes([
		fact(
			'Boarding',
			pipe(
				flight.boardingAt,
				Option.filter(() => !ground),
				Option.map(() => clockIn(boardsAt(flight), flight.from.timeZone))
			)
		),
		fact(
			'Terminal',
			pipe(
				flight.live,
				Option.flatMap(Struct.get('departureTerminal')),
				Option.filter(() => !ground)
			)
		),
		fact(
			postOf(flight),
			Option.filter(gate.current, () => current && !cancelledOf(flight))
		),
		Option.map(places, place => ({label: place.label, value: place.value})),
		fact(
			'Group',
			Option.filter(
				travellersLine(flight, traveller => traveller.boardingGroup),
				() => !ground
			)
		)
	])
	const matchingDocs = Array.filter(
		options.documents ?? Array.empty<FlightDocument>(),
		doc => doc.flightId === flight.id
	)
	const times = departureTimes(flight)

	return {
		airline:
			position.day.length > 1
				? `${flight.airline} · ${legKind(position.day)} ${Number.increment(position.index)} of ${position.day.length}`
				: flight.airline,
		connection: Option.map(position.next, to => {
			const change = changeWords(flight, to)
			const trouble = troubleOf(to, now)
			return {
				id: 'connection',
				name: line([
					Option.some(`${titleOf(to)} to ${cityOf(to.to)}`),
					Option.filter(boardingPost(to, now, {current}), () => !cancelledOf(to))
				]),
				status: pipe(
					trouble,
					Option.map(Struct.get('status')),
					Option.orElse(() => Option.liftPredicate('warning' as const, () => change.tight))
				),
				subtitle: Option.match(trouble, {
					onNone: () => line([Option.some(changeLine(flight, to, now, {current}).text), change.was]),
					onSome: issue => issue.reason
				}),
				target: to.id,
				value: Option.some(clockIn(departureOf(to), to.from.timeZone))
			}
		}),
		// What the pass counts down to, under its status.
		countdown: countdownOf(flight, now, {ground}),
		details: Array.getSomes([
			Option.map(lastGate, last => ({label: last.label, value: `${last.value} · checked ${last.checked}`})),
			fact('Aircraft', Option.flatMap(flight.live, Struct.get('aircraft')))
		]),
		documents: Array.map(matchingDocs, (doc, index) => {
			const kind = (
				{
					'application/pdf': {label: 'PDF', symbol: 'doc.text'},
					'application/vnd.apple.pkpass': {label: 'Wallet pass', symbol: 'ticket'},
					'image/jpeg': {label: 'Image', symbol: 'photo'}
				} as const
			)[doc.mime]
			return {
				id: doc.id,
				label: matchingDocs.length === 1 ? kind.label : `${kind.label} ${Number.increment(index)}`,
				saved: HashSet.has(saved, doc.id),
				symbol: kind.symbol
			}
		}),
		facts: known,
		from: {
			name: endpoint(flight, flight.from),
			time: Option.getOrElse(times.value, Function.constant('')),
			// The departure as booked, struck through beside the one now expected once it moved.
			was: times.was
		},
		line: line([
			Option.some(dateOf(flight)),
			pipe(departureOf(flight), DateTime.distance(arrivalOf(flight)), travelTime, Option.some),
			Option.liftPredicate(`${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}`, () =>
				Array.isReadonlyArrayNonEmpty(stops)
			)
		]),
		links: [
			...(flight.mode === 'bus'
				? [
						{
							id: 'track',
							name: 'Track on FlixBus',
							subtitle: 'Check the operator’s live tracker',
							url: 'https://www.flixbus.it/track/'
						}
					]
				: []),
			...Array.map([flight.from, flight.to], (place, index) => ({
				id: `map:${index}`,
				name: place.name,
				subtitle: line([
					Option.some(index === 0 ? 'Departure · Apple Maps' : 'Arrival · Apple Maps'),
					labelled('Bay', place.bay)
				]),
				url: mapsLink(place, 'place')
			}))
		],
		// What the flight is doing now, with any delay beside it: the pass's headline.
		status: pipe(
			problem,
			Option.map(trouble => ({
				problem: trouble.status,
				text:
					trouble.status === 'warning' && delayOf(flight) >= 5
						? `${trouble.reason} · +${delayOf(flight)}m`
						: trouble.reason
			})),
			Option.orElse(() => Option.some(statusOf(flight, now)))
		),
		// A train's calls between its stations once the operator reports them.
		stops: Array.map(stops, stop => ({name: stop.name, time: clockIn(stop.at, flight.from.timeZone)})),
		title: titleOf(flight),
		to: {name: endpoint(flight, flight.to), time: arrivalClockOf(flight)},
		// The same transfer is reachable from either leg, including after the day advances on arrival.
		transfer: pipe(
			position.next,
			Option.flatMap(next => transferPoint(flight, next, now)),
			Option.orElse(() =>
				pipe(
					position.day,
					Array.get(Number.decrement(position.index)),
					Option.flatMap(before => transferPoint(before, flight, now))
				)
			)
		),
		travellerCount: flight.travellers.length,
		// Who sits where. One traveller's seat and group are the pass's own, and their cancellation is the leg's.
		travellers: Array.flatMap(flight.travellers, (traveller, index) => {
			const cancelled = several && traveller.status === 'cancelled'
			const subtitle = line([
				Option.liftPredicate('Cancelled', () => cancelled),
				labelled(
					'Group',
					Option.filter(traveller.boardingGroup, () => several)
				),
				traveller.confirmation
			])
			if (!several && Option.isNone(traveller.name) && String.isEmpty(subtitle)) return []
			return [
				{
					id: `traveller-${index}`,
					name: Option.getOrElse(traveller.name, Function.constant('Traveller')),
					status: Option.liftPredicate('error' as const, () => cancelled),
					subtitle,
					value: Option.filter(placeLabel(traveller, flight.mode), () => several)
				} satisfies PassRow
			]
		})
	}
}

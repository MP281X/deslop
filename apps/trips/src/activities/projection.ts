import {Array, DateTime, Number, Option, Schema, Struct, pipe} from 'effect'

import {ActivityProps, ActivityPropsJson} from './contract.ts'
import {PATIENCE} from './policy.ts'

import {dayDoneOf} from '#day/shared.ts'
import {legOf} from '#itinerary/shared.ts'
import {CHECK_DEPARTURE, delayOf, divertedOf, goAt, paceOf, stillBoarding} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Ride} from '#rides/contract.ts'
import {arrivalOf, cancelledOf, nextGateExpiry, originOf} from '#rides/shared.ts'

const encoder = new TextEncoder()
function size(value: string) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- The byte budget includes JSON escapes for a known string during synchronous truncation.
	return encoder.encode(Schema.encodeSync(Schema.fromJsonString(Schema.String))(value)).length
}

// Bound text by its bytes on the wire, including escapes. Never split a surrogate pair.
function brief(text: string, budget: number) {
	if (size(text) <= budget) return text
	const chars = Array.fromIterable(text)

	return `${pipe(
		chars,
		Array.take(
			pipe(
				chars,
				Array.findFirstIndex(
					(_, index) => size(pipe(chars, Array.take(Number.increment(index)), Array.join(''))) > budget - 3
				),
				Option.getOrElse(() => chars.length)
			)
		),
		Array.join('')
	)}…`
}

export function alertText(alert: {body: string; title: string}) {
	return {body: brief(alert.body, 240), title: brief(alert.title, 150)}
}

function ending(journey: Journey, last: Ride, current: Step, options: {held: boolean}) {
	if (cancelledOf(current.ride) || divertedOf(current.ride)) return dayDoneOf([current.ride])
	if (options.held) {
		return {
			glyph: 'exclamationmark.triangle.fill' as const,
			verb: current.phase === 'boarding' ? CHECK_DEPARTURE : 'Check arrival'
		}
	}
	if (last.id === Array.lastNonEmpty(journey).id || cancelledOf(last) || divertedOf(last)) return dayDoneOf([last])
	return {glyph: 'figure.walk' as const, verb: 'Check next connection'}
}

// Reserve 1,296 bytes for the APNs envelope (including both channel fields on a start), attributes and alert.
export function projection(journey: Journey, current: Step, now: DateTime.Utc) {
	// A live report can contradict the clock in either direction. A landing ends this leg even before its estimate.
	const held =
		stillBoarding(current) ||
		(current.phase !== 'landed' && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(current.ride)))
	const left = current.phase === 'taxiing' || current.phase === 'airborne'
	const remaining = Array.drop(journey, current.index)
	function project(count: number, limit: number) {
		const last = remaining[Number.decrement(count)] ?? current.ride
		return ActivityProps.make({
			done: ending(journey, last, current, {held}),
			// Only a ride still to board shows where, so only its report can go quiet on the phone.
			freshUntil: Option.map(
				nextGateExpiry(
					pipe(
						remaining,
						Array.take(count),
						Array.filter(ride => !left || ride.id !== current.ride.id)
					),
					now
				),
				DateTime.addDuration(PATIENCE)
			),
			held: Option.liftPredicate(0, () => held),
			legs: pipe(
				remaining,
				Array.take(count),
				Array.map((ride, place) => {
					const leg = legOf(journey, current.index + place, now, {})
					function cut(text: Option.Option<string>) {
						return Option.map(text, found => brief(found, limit))
					}
					const goes = goAt(ride)
					return {
						arrives: leg.arrives,
						arrivesAt: leg.arrivesAt,
						arrivesWas: leg.arrivesWas,
						coach: cut(leg.coach),
						departs: leg.departs,
						departsAt: leg.departsAt,
						departsWas: leg.departsWas,
						from: brief(originOf(ride), limit),
						glyph: leg.symbol,
						goAt: goes,
						late: Option.liftPredicate(delayOf(ride), minutes => minutes >= 1),
						onward: leg.onward,
						paces: {going: paceOf(ride, goes), waiting: paceOf(ride, DateTime.subtractDuration(goes, '1 millis'))},
						post: Option.liftPredicate(
							{
								label: leg.post,
								last: Option.as(leg.seen, true as const),
								value: cut(
									pipe(
										leg.gate,
										Option.map(Struct.get('value')),
										Option.orElse(() => Option.map(leg.seen, Struct.get('value')))
									)
								),
								was: cut(Option.flatMap(leg.gate, Struct.get('previous')))
							},
							() => Option.isNone(leg.failed) && !leg.past
						),
						problem: leg.failed,
						seat: cut(leg.seat),
						title: brief(leg.number, limit),
						to: brief(leg.toCity, limit)
					}
				})
			),
			phase: current.phase
		})
	}
	// Nothing follows a leg that will not run until the next look finds the way on. iOS drops a Live Activity that takes over 2 MB to draw, and two legs with long names took 1.9 MB, so only the next one is drawn ahead; a landing brings the one after it.
	// The next leg matters more than long names.
	return pipe(
		cancelledOf(current.ride) || divertedOf(current.ride) || remaining.length === 1 ? [1] : [2, 1],
		Array.cartesian([80, 24, 12]),
		Array.findFirst(pair => {
			const candidate = project(pair[0], pair[1])
			// A broadcast adds when it was sent, so that counts too.
			const sent = ActivityProps.make(Struct.assign(candidate, {updatedAt: Option.some(now)}))
			// oxlint-disable-next-line effecttsgo/schema-sync -- Measure the escaped wire representation, including the JSON string around props.
			return Option.liftPredicate(candidate, () => size(Schema.encodeSync(ActivityPropsJson)(sent)) <= 2800)
		}),
		Option.getOrElse(() => project(1, 12))
	)
}

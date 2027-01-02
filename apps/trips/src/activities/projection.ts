import {Array, DateTime, Number, Option, Schema, Struct, pipe} from 'effect'

import {ActivityProps, ActivityPropsJson, Berth} from './contract.ts'
import {PATIENCE} from './policy.ts'

import {dayDoneOf} from '#day/shared.ts'
import {dayTimeline} from '#itinerary/shared.ts'
import type {Leg} from '#itinerary/shared.ts'
import {
	CHECK_ARRIVAL,
	CHECK_CONNECTION,
	CHECK_DEPARTURE,
	delayOf,
	divertedOf,
	goAt,
	paceOf,
	stillArriving,
	stillBoardable,
	stillBoarding
} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import {alightsExpiry, cancelledOf, firstInstant, nextGateExpiry, originOf} from '#rides/shared.ts'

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

function ending(journey: Journey, last: Leg, current: Step, options: {held: boolean}) {
	if (cancelledOf(current.ride) || divertedOf(current.ride)) return dayDoneOf([current.ride])
	if (current.phase === 'missed') {
		return {glyph: 'exclamationmark.triangle.fill' as const, verb: CHECK_CONNECTION}
	}
	if (options.held) {
		return {
			glyph: 'exclamationmark.triangle.fill' as const,
			verb: current.phase === 'boarding' ? CHECK_DEPARTURE : CHECK_ARRIVAL
		}
	}
	if (last.id === Array.lastNonEmpty(journey).id || cancelledOf(last.ride) || divertedOf(last.ride) || last.missed) {
		return dayDoneOf([last.ride], {step: last.step})
	}
	return {glyph: 'figure.walk' as const, verb: 'Check next connection'}
}

// Reserve 1,296 bytes for the APNs envelope (including both channel fields on a start), attributes and alert.
export function projection(journey: Journey, current: Step, now: DateTime.Utc) {
	// A live report can contradict the clock in either direction. A landing ends this leg even before its estimate.
	const built = dayTimeline(journey, now, {})
	const held = stillBoarding(current) || stillArriving(current, now)
	const left = current.phase === 'taxiing' || current.phase === 'airborne'
	const remaining = Array.drop(built.legs, current.index)
	function project(count: number, limit: number) {
		const slice = Array.take(remaining, count)
		const last = slice[Number.decrement(slice.length)] ?? Array.headNonEmpty(built.legs)
		return ActivityProps.make({
			done: ending(journey, last, current, {held}),
			// Only a ride still to board shows where, and the last one where it gets in, so only their reports can go quiet on the phone.
			freshUntil: pipe(
				[
					nextGateExpiry(
						pipe(
							slice,
							Array.filter(
								leg =>
									(!left || leg.id !== current.ride.id) && (Option.isNone(leg.failed) || stillBoardable(leg.ride, now))
							),
							Array.map(Struct.get('ride'))
						),
						now
					),
					Option.filter(alightsExpiry(last.ride, now), () => Option.isNone(last.onward) && Option.isNone(last.failed))
				],
				Array.getSomes,
				firstInstant,
				Option.map(DateTime.addDuration(PATIENCE))
			),
			held: Option.liftPredicate(0, () => held),
			legs: Array.map(slice, (leg, index) => {
				function cut(text: Option.Option<string>) {
					return Option.map(text, found => brief(found, limit))
				}
				function boards(at: {readonly gate: Leg['gate']; readonly post: string; readonly seen: Leg['seen']}) {
					return Berth.make({
						label: at.post,
						last: Option.as(at.seen, true as const),
						value: cut(
							pipe(
								at.gate,
								Option.map(Struct.get('value')),
								Option.orElse(() => Option.map(at.seen, Struct.get('value')))
							)
						),
						was: cut(Option.flatMap(at.gate, Struct.get('previous')))
					})
				}
				const goes = goAt(leg.ride)
				const paces = leg.missed
					? {going: 'error' as const, waiting: 'error' as const}
					: {going: paceOf(leg.ride, goes), waiting: paceOf(leg.ride, DateTime.subtractDuration(goes, '1 millis'))}
				return {
					alights: Option.map(leg.alights, found =>
						Berth.make({
							label: leg.post,
							last: Option.as(found.seenAt, true as const),
							value: cut(Option.some(found.value)),
							was: Option.none()
						})
					),
					arrives: leg.arrives,
					arrivesAt: leg.arrivesAt,
					arrivesWas: leg.arrivesWas,
					changes: Option.as(leg.incoming, true as const),
					coach: cut(leg.coach),
					departs: leg.departs,
					departsAt: leg.departsAt,
					departsWas: leg.departsWas,
					// A change between two stations of one city names both.
					from: brief(Option.exists(leg.incoming, Struct.get('elsewhere')) ? leg.from : originOf(leg.ride), limit),
					glyph: leg.symbol,
					goAt: goes,
					late: Option.liftPredicate(delayOf(leg.ride), minutes => minutes >= 1),
					onward: Option.map(leg.onward, onward => ({
						post: Option.liftPredicate(boards(onward.next), () => Number.increment(index) === slice.length),
						text: onward.shortText,
						tone: onward.tone
					})),
					paces,
					post: Option.liftPredicate(boards(leg), () => Option.isNone(leg.failed) && !leg.past),
					problem: leg.failed,
					seat: cut(leg.seat),
					title: brief(leg.number, limit),
					to: brief(Option.exists(leg.onward, Struct.get('elsewhere')) ? leg.to : leg.toCity, limit)
				}
			}),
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

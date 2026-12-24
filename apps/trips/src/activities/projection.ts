import {Array, DateTime, Duration, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {clockIn} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'

import {ActivityProps, ActivityPropsJson} from './contract.ts'

import {dayDoneOf} from '#day/shared.ts'
import {lateWords, legOf} from '#itinerary/shared.ts'
import type {Leg} from '#itinerary/shared.ts'
import {CHECK_DEPARTURE, boardsAt, delayOf, divertedOf, landingDelayOf, stillBoarding} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Ride} from '#rides/contract.ts'
import {PLACE_WORDS, arrivalOf, cancelledOf, nextGateExpiry, reported} from '#rides/shared.ts'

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

// The one line a leg needs most: a change that no longer works or is tight, then how late it runs, then a change with time to spare.
function noteOf(leg: Leg, ride: Ride, options: {readonly aboard: boolean; readonly live: boolean}) {
	const change = Option.map(leg.onward, onward => {
		if (onward.state === 'broken') return {text: `${onward.text}, ${onward.number}`, tone: Option.some<State>('error')}
		return {
			text: options.aboard ? onward.text : `${leg.toCity}, ${onward.text}`,
			tone: Option.liftPredicate<State>('warning', () => onward.state === 'tight')
		}
	})
	// A flight is counted down to its boarding, so its departure is told here.
	// Each moment tells its own lateness, since the phone turns to it with no word from the server: the departure's before it, the arrival's on board.
	const late = options.aboard ? landingDelayOf(ride) : delayOf(ride)
	const leaves = leg.mode === 'flight' && !options.aboard ? `, leaves ${leg.departs}` : ''
	return Option.firstSomeOf([
		Option.filter(change, found => Option.isSome(found.tone)),
		pipe(
			leg.late,
			Option.filter(() => options.live),
			Option.map(() => ({
				text: `${lateWords(late)}${leaves}`,
				tone: Option.some<State>(late >= 1 ? 'warning' : 'healthy')
			}))
		),
		change
	])
}

// Reserve 1,296 bytes for the APNs envelope (including both channel fields on a start), attributes and alert.
export function projection(journey: Journey, current: Step, now: DateTime.Utc) {
	// A live report can contradict the clock in either direction. A landing ends this leg even before its estimate.
	const held =
		stillBoarding(current) ||
		(current.phase !== 'landed' && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(current.ride)))
	const remaining = Array.drop(journey, current.index)
	function project(count: number, limit: number) {
		const last = remaining[Number.decrement(count)] ?? current.ride
		return ActivityProps.make({
			delay: Duration.minutes(delayOf(current.ride)),
			done: ending(journey, last, current, {held}),
			freshUntil: nextGateExpiry(Array.take(remaining, Number.increment(count)), now),
			held: Option.liftPredicate(0, () => held),
			legs: pipe(
				remaining,
				Array.take(count),
				Array.map((ride, place) => {
					const leg = legOf(journey, current.index + place, now, {})
					const live = Option.isSome(reported(ride, now))
					function cut(text: Option.Option<string>) {
						return Option.map(text, found => brief(found, limit))
					}
					function note(options: {readonly aboard: boolean}) {
						return Option.map(noteOf(leg, ride, {...options, live}), found => ({
							...found,
							text: brief(found.text, limit + 40)
						}))
					}
					return {
						aboard: note({aboard: true}),
						ahead: note({aboard: false}),
						arrives: leg.arrives,
						arrivesAt: leg.arrivesAt,
						arrivesWas: leg.arrivesWas,
						boards: pipe(
							ride.boardingAt,
							Option.filter(() => ride.mode === 'flight'),
							Option.map(() => ({at: boardsAt(ride), clock: clockIn(boardsAt(ride), ride.from.timeZone)}))
						),
						departs: leg.departs,
						departsAt: leg.departsAt,
						departsWas: leg.departsWas,
						glyph: leg.symbol,
						places: cut(
							pipe(
								[...Option.toArray(Option.map(leg.coach, PLACE_WORDS.coach)), ...Option.toArray(leg.seat)],
								Array.filter(String.isNonEmpty),
								Array.join(', '),
								Option.liftPredicate(String.isNonEmpty)
							)
						),
						post: Option.liftPredicate(
							{
								label: leg.post,
								value: cut(Option.map(leg.gate, Struct.get('value'))),
								was: cut(Option.flatMap(leg.gate, Struct.get('previous')))
							},
							() => leg.state.state === 'progress'
						),
						problem: Option.liftPredicate(leg.state.text, () => leg.state.state === 'error'),
						title: brief(leg.number, limit),
						to: brief(leg.toCity, limit)
					}
				})
			),
			phase: current.phase
		})
	}
	// Nothing follows a leg that will not run until the next look finds the way on.
	const most = cancelledOf(current.ride) || divertedOf(current.ride) ? 1 : Number.min(remaining.length, 5)
	// The next legs matter more than long names. The next round replenishes them on landing.
	for (const count of Array.reverse(Array.range(1, most))) {
		for (const limit of [80, 24, 12]) {
			const candidate = project(count, limit)
			// A broadcast adds when it was sent, so that counts too.
			const sent = ActivityProps.make(Struct.assign(candidate, {updatedAt: Option.some(now)}))
			// oxlint-disable-next-line effecttsgo/schema-sync -- Measure the escaped wire representation, including the JSON string around props.
			if (size(Schema.encodeSync(ActivityPropsJson)(sent)) <= 2800) return candidate
		}
	}
	return project(1, 12)
}

import {Array, DateTime, Duration, Number, Option, Schema, pipe} from 'effect'

import {ActivityProps, ActivityPropsJson} from './contract.ts'

import {dayDoneOf, dayLegsOf, dayLineOf, dayStepsOf} from '#day/shared.ts'
import type {Flight} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, departureOf, gateAt, moved, nextGateExpiry} from '#flights/shared.ts'
import {delayOf, divertedOf} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'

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

function ending(journey: Journey, last: Flight, current: Flight, options: {held: boolean}) {
	if (cancelledOf(current) || divertedOf(current)) return dayDoneOf([current])
	if (options.held) return {glyph: 'exclamationmark.triangle.fill' as const, verb: 'Check arrival'}
	if (last.id === Array.lastNonEmpty(journey).id || cancelledOf(last) || divertedOf(last)) return dayDoneOf([last])
	return {glyph: 'figure.walk' as const, verb: 'Check next connection'}
}

// Reserve 1,296 bytes for the APNs envelope (including both channel fields on a start), attributes and alert.
export function projection(journey: Journey, current: Step, now: DateTime.Utc) {
	const legs = Array.zipWith(dayLegsOf(journey, now), journey, (leg, flight) => {
		const active = !cancelledOf(flight)
		return {
			...leg,
			arrivesChanged: Option.liftPredicate(true, () => active && moved(flight.arrives, arrivalOf(flight))),
			departsChanged: Option.liftPredicate(true, () => active && moved(flight.departs, departureOf(flight)))
		}
	})
	const steps = dayStepsOf(journey, now)
	const line = dayLineOf(journey, steps)
	const remaining = Array.drop(journey, current.index)
	// A live report can contradict the clock in either direction. A landing ends this leg even before its estimate.
	const landed = current.phase === 'landed'
	const held = !landed && DateTime.isGreaterThanOrEqualTo(now, arrivalOf(current.flight))
	const interrupted = cancelledOf(current.flight) || divertedOf(current.flight)
	// A missed connection's earlier estimate must never overlap the inbound leg's countdown.
	const advancing = pipe(
		steps,
		Array.filter(step => !landed && !held && step.leg >= current.index && (!interrupted || step.leg === current.index)),
		Array.mapAccum(Option.none<DateTime.Utc>(), (at, step) =>
			Option.exists(at, before => DateTime.isGreaterThanOrEqualTo(before, step.at))
				? ([at, Option.none<typeof step>()] as const)
				: ([Option.some(step.at), Option.some(step)] as const)
		),
		pair => Array.getSomes(pair[1])
	)
	function project(count: number, limit: number, route: ActivityProps['legs'] = legs, offset = 0) {
		const last = remaining[Number.decrement(count)] ?? current.flight
		const compact = limit < 80
		return ActivityProps.make({
			delay: Duration.minutes(delayOf(current.flight)),
			done: ending(journey, last, current.flight, {held}),
			freshUntil: nextGateExpiry(Array.take(remaining, Number.increment(count)), now),
			gate: Option.map(current.gate.current, text => brief(text, limit)),
			held: Option.liftPredicate(current.index - offset, () => held),
			legs: Array.map(route, leg => ({
				...leg,
				from: brief(leg.from, limit),
				seat: Option.map(leg.seat, text => brief(text, limit)),
				status: compact ? Option.none() : leg.status,
				title: brief(leg.title, limit),
				to: brief(leg.to, limit)
			})),
			// Older widgets still read the progress line, even when only its endpoints fit.
			line: compact ? {...line, parts: [], ticks: []} : line,
			phase: current.phase,
			steps: pipe(
				advancing,
				Array.filter(step => step.leg < current.index + count),
				Array.map(step => {
					const flight = journey[step.leg] ?? current.flight
					const gate = gateAt(flight, now)
					const post = pipe(
						gate.current,
						Option.filter(
							() =>
								!cancelledOf(flight) &&
								!divertedOf(flight) &&
								DateTime.isLessThanOrEqualTo(step.at, departureOf(flight))
						),
						Option.map(text => brief(text, limit))
					)
					const changed = Option.exists(gate.previous, old => !Option.contains(gate.current, old))
					return {
						...step,
						compact: changed ? Option.map(step.compact, text => brief(text, 12)) : Option.none(),
						detail: brief(step.detail, limit),
						detailWarn: step.detailWarn && changed,
						leg: step.leg - offset,
						next: compact ? '' : brief(step.next, limit),
						post,
						problem: step.detailWarn && !changed ? Option.none() : Option.map(step.problem, text => brief(text, limit))
					}
				})
			)
		})
	}
	// Preserve route context first, then offline countdowns. The next round replenishes them on landing.
	for (const count of Array.reverse(Array.range(1, Number.min(remaining.length, 5)))) {
		for (const limit of [80, 24, 12]) {
			const candidate = project(count, limit)
			// oxlint-disable-next-line effecttsgo/schema-sync -- Measure the escaped wire representation, including the JSON string around props.
			if (size(Schema.encodeSync(ActivityPropsJson)(candidate)) <= 2800) return candidate
		}
	}
	// Even when the route alone exceeds the budget, keep both ends and the active leg.
	return project(
		1,
		24,
		Array.filter(legs, (_, index) => index === 0 || index === current.index || index === Number.decrement(legs.length)),
		Number.max(0, Number.decrement(current.index))
	)
}

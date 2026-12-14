import {Array, DateTime, Duration, Number, Option, Schema, pipe} from 'effect'

import {ActivityProps, ActivityPropsJson} from './contract.ts'

import {dayDoneOf, dayLegsOf, dayLineOf, dayStepsOf} from '#day/shared.ts'
import type {Flight} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, nextGateExpiry} from '#flights/shared.ts'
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

function ending(journey: Journey, last: Flight) {
	if (last.id === Array.lastNonEmpty(journey).id || cancelledOf(last) || divertedOf(last)) return dayDoneOf([last])
	return {glyph: 'figure.walk' as const, verb: 'Check next connection'}
}

// Reserve 1,296 bytes for the APNs envelope (including both channel fields on a start), attributes and alert.
export function projection(journey: Journey, current: Step, now: DateTime.Utc) {
	const legs = dayLegsOf(journey, now)
	const steps = dayStepsOf(journey, now)
	const remaining = Array.drop(journey, current.index)
	function project(count: number, limit: number) {
		const last = pipe(
			remaining,
			Array.take(count),
			Array.last,
			Option.getOrElse(() => current.flight)
		)

		// Never let an earlier estimate for a missed connection overlap the inbound leg's countdown.
		const advancing = pipe(
			steps,
			Array.filter(step => step.leg >= current.index && step.leg < current.index + count),
			Array.map(step => ({
				...step,
				compact: Option.map(step.compact, text => brief(text, 12)),
				detail: brief(step.detail, limit),
				leg: step.leg - current.index,
				next: brief(step.next, limit),
				problem: Option.map(step.problem, text => brief(text, limit))
			})),
			Array.mapAccum(Option.none<DateTime.Utc>(), (at, step) =>
				Option.exists(at, before => DateTime.isGreaterThanOrEqualTo(before, step.at))
					? ([at, Option.none<typeof step>()] as const)
					: ([Option.some(step.at), Option.some(step)] as const)
			),
			pair => Array.getSomes(pair[1])
		)
		const line = dayLineOf(journey, steps)
		return ActivityProps.make({
			delay: Duration.minutes(delayOf(current.flight)),
			done: ending(journey, last),
			freshUntil: nextGateExpiry(Array.take(remaining, Number.increment(count)), now),
			gate: Option.map(current.gate.current, text => brief(text, limit)),
			legs: pipe(
				legs,
				Array.drop(current.index),
				Array.take(count),
				Array.map(leg => ({
					...leg,
					from: brief(leg.from, limit),
					title: brief(leg.title, limit),
					to: brief(leg.to, limit)
				}))
			),
			line:
				journey.length <= Number.increment(count)
					? line
					: {
							...line,
							parts: pipe(
								line.parts,
								Array.filter(part => DateTime.isGreaterThanOrEqualTo(part.to, current.since)),
								Array.take(Number.increment(count * 2))
							),
							ticks: pipe(
								line.ticks,
								Array.filter(tick => DateTime.between(tick, {maximum: arrivalOf(last), minimum: current.since})),
								Array.take(count)
							)
						},
			phase: current.phase,
			steps: advancing
		})
	}
	for (const count of Array.reverse(Array.range(1, Number.min(remaining.length, 5)))) {
		const candidate = project(count, 80)
		// oxlint-disable-next-line effecttsgo/schema-sync -- Each candidate is constructed by ActivityProps.make and measured in its wire representation before choosing one.
		if (size(Schema.encodeSync(ActivityPropsJson)(candidate)) <= 2800) return candidate
	}
	return project(1, 32)
}

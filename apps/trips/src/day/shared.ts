import {Array, DateTime, Duration, Option} from 'effect'

import {STATUS} from '@deslop/components/format'

import type {Glyph} from '#activities/contract.ts'
import type {Mode} from '#flights/contract.ts'
import {arrivalOf, cancelledOf} from '#flights/shared.ts'
import {divertedOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

// Each mode's symbol, the same on the Live Activity, the list and the web.
export const MODE_GLYPHS = {bus: 'bus', flight: 'airplane', train: 'tram.fill'} satisfies Record<Mode, Glyph>

// When the day's activity ends: a quarter of an hour after the last arrival.
export function dayEndOf(journey: Journey) {
	return DateTime.addDuration(arrivalOf(Array.lastNonEmpty(journey)), Duration.minutes(15))
}

// What the activity shows once every step passed: how the day ended; the arrival's clock already stands beside its code.
export function dayDoneOf(journey: Journey) {
	const last = Array.lastNonEmpty(journey)
	if (cancelledOf(last) || divertedOf(last)) {
		return {glyph: 'exclamationmark.triangle.fill' as const, verb: cancelledOf(last) ? STATUS.cancelled : 'Diverted'}
	}
	const finished = last.mode === 'flight' ? 'Landed' : 'Arrived'
	const confirmed = Option.exists(last.live, live => live.state === 'arrived' || live.state === 'landed')
	return {
		glyph: last.mode === 'flight' ? 'airplane.arrival' : MODE_GLYPHS[last.mode],
		verb: confirmed ? finished : 'Scheduled arrival'
	} satisfies {glyph: Glyph; verb: string}
}

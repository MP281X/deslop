import {Array, DateTime, Duration} from 'effect'

import {STATUS} from '@deslop/components/format'

import type {Glyph} from '#activities/contract.ts'
import {CHECK_CONNECTION, divertedOf} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'
import type {Mode} from '#rides/contract.ts'
import {arrivalOf, cancelledOf, landed} from '#rides/shared.ts'

// Each mode's symbol, the same on the Live Activity, the list and the web.
export const MODE_GLYPHS = {bus: 'bus', flight: 'airplane', train: 'tram.fill'} satisfies Record<Mode, Glyph>

// When the day's activity ends: a quarter of an hour after the last arrival.
export function dayEndOf(journey: Journey) {
	return DateTime.addDuration(arrivalOf(Array.lastNonEmpty(journey)), Duration.minutes(15))
}

// What the activity shows once every step passed: how the day ended; the arrival's clock already stands beside its code.
export function dayDoneOf(journey: Journey, options: {readonly step?: Step} = {}) {
	const last = Array.lastNonEmpty(journey)
	if (cancelledOf(last) || divertedOf(last)) {
		return {glyph: 'exclamationmark.triangle.fill' as const, verb: cancelledOf(last) ? STATUS.cancelled : 'Diverted'}
	}
	if (options.step?.phase === 'missed') {
		return {glyph: 'exclamationmark.triangle.fill' as const, verb: CHECK_CONNECTION}
	}
	const finished = last.mode === 'flight' ? 'Landed' : 'Arrived'
	return {
		glyph: last.mode === 'flight' ? 'airplane.arrival' : MODE_GLYPHS[last.mode],
		verb: landed(last) ? finished : 'Scheduled arrival'
	} satisfies {glyph: Glyph; verb: string}
}

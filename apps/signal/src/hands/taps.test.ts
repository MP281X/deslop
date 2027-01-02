import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Option} from 'effect'

import {Grab} from './grab.ts'
import {Press} from './presses.ts'
import type {Change} from './presses.ts'
import {Taps} from './taps.ts'

import {smaller} from '#rules/math.ts'

const HELD = [
	{flicks: false, hold: 'pressed', press: Press.Hook},
	{flicks: false, hold: 'released', press: Press.Hook}
] as const

// A thumb on the middle of the button slides up and aside until a time, and lifts some time.
function presses(way: {readonly lifts: number; readonly slides: number; readonly up: number; readonly x: number}) {
	const grab = new Grab(Function.constant({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466}))
	const changes = MutableRef.make(Array.empty<Change>())
	const taps = new Taps({
		grab,
		on: change => {
			MutableRef.update(changes, Array.append(change))
		},
		pick: Function.constVoid
	})
	const from = {...grab.place, at: 0, id: 1, still: false}
	taps.land(from, Option.none)
	for (const nth of Array.range(1, Math.floor(way.lifts / 8))) {
		const share = smaller(1, (nth * 8) / way.slides)
		taps.move({at: nth * 8, id: 1, x: from.x + way.x * share, y: from.y - way.up * share})
		taps.tick(nth * 8, Function.constTrue)
	}
	taps.lift({at: way.lifts, id: 1, x: from.x + way.x, y: from.y - way.up}, 'released')
	return Array.map(changes.current, change => ({
		flicks: Option.isSome(change.flick),
		hold: change.hold,
		press: change.press
	}))
}

describe('the thumb on the button of the hook', () => {
	it.each([0, 12, 24, 40])('holds the rope although it slides %d points as it comes down', x => {
		assert.deepStrictEqual(presses({lifts: 550, slides: 50, up: 0, x}), Array.copy(HELD))
	})

	it('throws with a short sloppy tap', () => {
		assert.deepStrictEqual(presses({lifts: 70, slides: 50, up: 0, x: 14}), Array.copy(HELD))
	})

	it('only jumps with a flick', () => {
		assert.deepStrictEqual(presses({lifts: 110, slides: 110, up: 44, x: 4}), [
			{flicks: true, hold: 'released', press: Press.Hook}
		])
	})
})

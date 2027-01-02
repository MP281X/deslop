import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Option} from 'effect'

import {Aim} from './aim.ts'
import {Grab} from './grab.ts'
import {Press} from './presses.ts'
import type {Change} from './presses.ts'
import {Taps} from './taps.ts'

import {Game} from '#rules/game.ts'
import {smaller} from '#rules/math.ts'
import {makePost} from '#rules/solid.ts'
import {createTestLand} from '#test/land.ts'
import {standing} from '#test/rope.ts'

const HELD = [
	{flicks: false, hold: 'pressed', press: Press.Hook},
	{flicks: false, hold: 'released', press: Press.Hook}
] as const

// A thumb on the middle of the button slides up and aside until a time, and lifts some time.
function presses(way: {readonly lifts: number; readonly slides: number; readonly up: number; readonly x: number}) {
	const grab = new Grab(Function.constant({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466}))
	// An oak before him.
	const posts = [makePost({name: 'oak', r: 0.3, x: 0, y0: 0, y1: 9, z: 10})]
	const game = new Game({...createTestLand(), ...standing(posts), ground: Function.constant(0)})
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const me = Option.getOrThrow(game.m.fighter(0))
	grab.see(me, new Aim(me, game.land, Option.none), {lock: -1, wish: Option.none(), yaw: 0})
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

	it('holds the rope although it goes on sliding all the while', () => {
		assert.deepStrictEqual(presses({lifts: 550, slides: 550, up: 0, x: 165})[0], HELD[0])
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

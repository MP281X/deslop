import {drawn} from './strokes.ts'
import type {Dot, Strokes} from './strokes.ts'

import {Ink} from '#menu/ink.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

// Milliseconds the bow of a dash stays once it is whole.
const WHOLE = 220
// Seconds a dash asked for too early shakes it.
const SHAKES = 0.18

function bowLine(at: Dot, long: number) {
	return {
		by: {x: at.x, y: at.y + long * 0.3},
		from: {x: at.x - long / 2, y: at.y},
		rim: 1.2,
		seed: 6,
		to: {x: at.x + long / 2, y: at.y}
	}
}

// A dash comes back as a bow in his colour, drawn from one end to the other: under the mark of the thumb that flicks, or at
// his feet. Asked for too early, it shakes and goes pale; whole again, it springs open, even as the next dash begins.
export class Bow {
	// Its place is free to follow the thumb: not while it is drawn.
	loose = true
	// He asked too early since this was last read.
	refused = false
	private denied = -Infinity
	private left = 0
	private whole = -Infinity

	see(me: Fighter, at: number) {
		const begins = me.pause > this.left
		if (this.left > 0 && (begins || me.pause === 0) && !me.dead) this.whole = at
		this.left = me.pause
		this.loose = begins || me.pause === 0
		const again = me.denied !== this.denied && me.time - me.denied < SHAKES
		this.denied = me.denied
		if (again) this.refused = true
		return again
	}

	draw(
		strokes: Strokes,
		me: Fighter,
		look: {readonly at: Dot; readonly ink: number; readonly long: number},
		options: {readonly at: number; readonly still: boolean}
	) {
		if (me.dead) return
		const gone = (options.at - this.whole) / WHOLE
		if (gone < 1) {
			const wide = look.long * (options.still ? 1 : 1 + 0.5 * drawn(gone))
			strokes.add({
				...bowLine(look.at, wide),
				alpha: 1 - gone ** 2,
				end: 1,
				half: 3.4,
				ink: look.ink,
				start: 0,
				tear: 1.6
			})
		}
		if (this.left === 0) return
		const share = 1 - this.left / (me.feel.dash.pause * HZ)
		const shakes = clamp(1 - (me.time - me.denied) / SHAKES)
		const aside = options.still ? 0 : 9 * shakes * Math.sin(shakes * 16)
		const line = bowLine({x: look.at.x + aside, y: look.at.y}, look.long)
		strokes.add({...line, alpha: 0.75, end: 1, half: 1.3 + 2 * shakes, ink: Ink.Black, start: share, tear: 1})
		const ink = shakes > 0.4 ? Ink.Bone : look.ink
		strokes.add({...line, alpha: 1, end: share, half: 3.2 + 1.4 * shakes, ink, start: 0, tear: 1.6})
	}
}

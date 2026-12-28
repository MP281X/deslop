// The one sign of the hook: a red cut on what it would take, and the same one under the thumb. Another place is another
// cut: the old one is torn off, the new one struck on.
import {Array, Number, Option, pipe} from 'effect'

import type {Dot} from './strokes.ts'

import {atNum, larger, smaller} from '#rules/math.ts'

// Milliseconds of a picture on a phone.
const PICTURE = 1000 / 30
// Milliseconds until the hand draws a cut again.
const REDRAW = 400
const PER = 12
// Cuts of one picture: two that are there and what is being torn off.
const MOST = 12

// How long and thick each is, in points, and the drawings there are of it.
export const CUTS = {
	foe: {drawn: [13, 14, 15, 16], long: 20, thick: 4.2},
	roof: {drawn: [3, 6, 10, 12], long: 34, thick: 5},
	thumb: {drawn: [19, 20, 21, 24], long: 22, thick: 4.2}
} as const

export type Shape = {readonly drawn: readonly number[]; readonly long: number; readonly thick: number}

export type Cut = {
	readonly angle: number
	readonly at: Dot
	// Another one is another cut.
	readonly key: number
	// Pressed, it splits along the brush.
	readonly open: boolean
	readonly shape: Shape
}

type Struck = {
	readonly angle: number
	readonly at: Dot
	readonly born: number
	readonly drawing: number
	readonly key: number
	// How often the hand has drawn it again.
	readonly nth: number
	readonly open: number
	readonly shape: Shape
}

type Torn = {readonly cut: Struck; readonly since: number}

function shake(cut: Struck, nth: number) {
	return ((Math.sin((cut.drawing * 7 + cut.nth) * 91.7 + nth * 37.3) * 4375.85) % 1) * 0.5
}

// One place where a cut can be.
export class Mark {
	private cut = Option.none<Struck>()
	private struck = 0
	private torn: readonly Torn[] = []

	// None: there is none now.
	put(wanted: Option.Option<Cut>, at: number, options: {readonly still: boolean}) {
		const was = Option.filter(this.cut, cut => Option.exists(wanted, next => next.key === cut.key))
		if (Option.isNone(was)) {
			this.torn = [...this.torn, ...Array.map(Option.toArray(this.cut), cut => ({cut, since: at}))]
		}
		this.torn = Array.filter(this.torn, one => at - one.since < PICTURE * 1.9)
		this.cut = Option.map(wanted, next => {
			const cut = Option.getOrElse(was, () => this.strike(next, at))
			const nth = options.still ? 0 : Math.floor((at - cut.born) / REDRAW)
			const stays = next.shape === CUTS.thumb && nth === cut.nth && Math.abs(next.angle - cut.angle) <= 0.5
			return {
				...cut,
				angle: stays ? cut.angle : next.angle,
				at: next.at,
				nth,
				open: next.open ? smaller(1, cut.open + 0.5) : larger(0, cut.open - 0.5)
			}
		})
	}

	private strike(cut: Cut, at: number) {
		this.struck = Number.increment(this.struck)
		return {...cut, born: at, drawing: atNum(cut.shape.drawn, this.struck % 4), nth: -1, open: 0} satisfies Struck
	}

	// Struck on over two pictures, torn off over two.
	shown(at: number) {
		return [
			...Array.map(Option.toArray(this.cut), cut => ({cut, on: at - cut.born < PICTURE * 0.9 ? 0.55 : 1, torn: 0})),
			...Array.map(this.torn, one => ({cut: one.cut, on: 1, torn: at - one.since < PICTURE * 0.9 ? 0.5 : 1}))
		]
	}
}

export class CutStrokes {
	count = 0
	readonly data = new Float32Array(PER * MOST)

	write(marks: readonly Mark[], at: number, options: {readonly still: boolean}) {
		const shown = pipe(
			marks,
			Array.flatMap(mark => mark.shown(at)),
			Array.take(MOST)
		)
		this.count = shown.length
		const by = options.still ? 0 : 1
		Array.forEach(shown, (one, nth) => {
			const angle = one.cut.angle + shake(one.cut, 1) * 0.05 * by
			this.data.set(
				[
					one.cut.at.x + shake(one.cut, 2) * 0.7 * by,
					one.cut.at.y + shake(one.cut, 3) * 0.7 * by,
					Math.cos(angle),
					Math.sin(angle),
					one.cut.shape.long,
					one.cut.shape.thick,
					one.cut.drawing,
					one.cut.nth,
					one.cut.open,
					one.on,
					one.torn,
					0
				],
				nth * PER
			)
		})
	}
}

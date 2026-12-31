// The strokes of one picture's marks, as the pen takes them.
import {Number} from 'effect'

import {Ink, WEIGHT} from '#menu/ink.ts'

// Numbers of a stroke, and strokes in a picture.
const PER = 16
// Up to 32 names of 12 glyphs at 12 segments each, plus other marks.
const MOST = 5120
export const STROKE_ROOM = PER * MOST

export type Dot = {readonly x: number; readonly y: number}

export type StrokeOptions = {
	readonly alpha?: number
	// Bent towards here, else straight.
	readonly by?: Dot
	// Which part of the line is drawn, else all of it.
	readonly end?: number
	readonly from: Dot
	// Half of how thick it is.
	readonly half: number
	readonly ink: number
	// The hair of the other tone round it.
	readonly rim: number
	readonly seed: number
	readonly start?: number
	// How ragged its ends are, 0 is round, -1 selects the hook brush and seal.
	readonly tear: number
	readonly to: Dot
}

// Fast at first: how far a pen has come along its line.
export function drawn(share: number) {
	return 1 - (1 - share) ** 3
}

export class Strokes {
	count = 0
	lettering = MOST
	readonly data = new Float32Array(PER * MOST)

	clear() {
		this.count = 0
		this.lettering = MOST
	}

	add(stroke: StrokeOptions) {
		const alpha = stroke.alpha ?? 1
		const start = stroke.start ?? 0
		const end = stroke.end ?? 1
		if ((end <= start && stroke.tear > 0) || alpha < 0.01) return
		const by = stroke.by ?? {x: (stroke.from.x + stroke.to.x) * 0.5, y: (stroke.from.y + stroke.to.y) * 0.5}
		this.put([
			stroke.from.x,
			stroke.from.y,
			by.x,
			by.y,
			stroke.to.x,
			stroke.to.y,
			stroke.half,
			stroke.seed,
			start,
			end,
			stroke.tear,
			stroke.rim,
			stroke.ink,
			alpha,
			this.count >= this.lettering ? -1 : 0,
			0
		])
	}

	private put(numbers: readonly number[]) {
		if (this.count === MOST) return
		this.data.set(numbers, this.count * PER)
		this.count = Number.increment(this.count)
	}

	// The whole track stays put. The last two slots select the brush and carry the cut and trim.
	life(
		at: Dot,
		look: {
			readonly half: number
			readonly left: number
			readonly long: number
			readonly lost: number
			readonly main: number
			readonly seed: number
			readonly trim: number
		}
	) {
		this.put([
			at.x,
			at.y,
			at.x + look.long / 2,
			at.y - look.half * 0.24,
			at.x + look.long,
			at.y,
			look.half,
			look.seed,
			0,
			1,
			look.lost,
			1,
			look.main,
			1,
			Number.increment(look.left),
			look.trim
		])
	}

	// A point, or one drawn out on its way.
	dot(at: Dot, look: {readonly alpha: number; readonly half: number; readonly x?: number; readonly y?: number}) {
		this.add({
			alpha: look.alpha,
			from: at,
			half: look.half,
			ink: Ink.Bone,
			rim: WEIGHT.hair,
			seed: 2,
			tear: 0,
			to: {x: at.x + (look.x ?? 0), y: at.y + (look.y ?? 0)}
		})
	}
}

// The strokes of one picture's marks, as the pen takes them.
import {Number} from 'effect'

// Numbers of a stroke, and strokes in a picture.
const PER = 16
const MOST = 2048
export const STROKE_ROOM = PER * MOST

export const Ink = {Black: 1, Bone: 0, Red: 2, Teal: 3} as const

export type Dot = {readonly x: number; readonly y: number}

export type Stroke = {
	readonly alpha: number
	// Bent towards here.
	readonly by: Dot
	// Which part of the line is drawn.
	readonly end: number
	readonly from: Dot
	// Half of how thick it is.
	readonly half: number
	readonly ink: number
	// The hair of the other tone round it.
	readonly rim: number
	readonly seed: number
	readonly start: number
	// How ragged its ends are, 0 is round.
	readonly tear: number
	readonly to: Dot
}

export class Strokes {
	count = 0
	readonly data = new Float32Array(PER * MOST)

	clear() {
		this.count = 0
	}

	add(stroke: Stroke) {
		if (this.count === MOST || (stroke.end <= stroke.start && stroke.tear > 0) || stroke.alpha < 0.01) return
		this.data.set(
			[
				stroke.from.x,
				stroke.from.y,
				stroke.by.x,
				stroke.by.y,
				stroke.to.x,
				stroke.to.y,
				stroke.half,
				stroke.seed,
				stroke.start,
				stroke.end,
				stroke.tear,
				stroke.rim,
				stroke.ink,
				stroke.alpha
			],
			this.count * PER
		)
		this.count = Number.increment(this.count)
	}

	// A point, or one drawn out on its way.
	dot(at: Dot, look: {readonly alpha: number; readonly half: number; readonly x?: number; readonly y?: number}) {
		const x = look.x ?? 0
		const y = look.y ?? 0
		this.add({
			alpha: look.alpha,
			by: {x: at.x + x * 0.5, y: at.y + y * 0.5},
			end: 1,
			from: at,
			half: look.half,
			ink: Ink.Bone,
			rim: 0.8,
			seed: 2,
			start: 0,
			tear: 0,
			to: {x: at.x + x, y: at.y + y}
		})
	}
}

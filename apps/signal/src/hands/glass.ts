// What all thumbs on the glass share: its size, the clock, how this hand's flicks lean, and the words they say.
import {Array, Number} from 'effect'

import {feel} from './feel.ts'
import type {Finger} from './finger.ts'

import {clamp, larger, smaller, wrap} from '#rules/math.ts'

export type Said = {
	readonly at: number
	// When that thumb landed.
	readonly born: number
	readonly finger: Finger
	// Which way, 0 up and above it to the right.
	readonly way: number
	readonly word: number
}

export type Edges = {
	readonly high: number
	readonly left: number
	readonly low: number
	readonly right: number
	readonly top: number
	readonly wide: number
}

// Points from the bottom below which the thumbs walk and fight; above it all of the glass turns the view.
export function lowOf(high: number) {
	return smaller(feel.glass.low.far, high * feel.glass.low.share)
}

export class Glass {
	// Milliseconds between two points of a thumb that moves.
	beat = 12
	edges: Edges = {high: 844, left: 0, low: 0, right: 0, top: 0, wide: 390}
	// Which way a thumb's up leans.
	lean = 0.1
	now = 0

	private said = Array.empty<Said>()
	private strokes = 0

	say(said: Said) {
		this.said[this.said.length] = said
	}

	// All that was said since it was last asked.
	hear() {
		const heard = this.said
		this.said = Array.empty<Said>()
		return heard
	}

	learn(angle: number) {
		const quarter = Math.PI / 2
		const off = wrap(angle - this.lean)
		const lean = off - Math.floor(off / quarter + 0.5) * quarter
		if (Math.abs(lean) >= 0.5) return
		this.lean = clamp(this.lean + lean * larger(0.05, 0.25 / (1 + this.strokes * 0.4)), -0.35, 0.45)
		this.strokes = Number.increment(this.strokes)
	}
}

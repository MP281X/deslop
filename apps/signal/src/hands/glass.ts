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

// Points from the bottom below which the fight corner lies; above it a resting thumb turns the view.
export function lowOf(high: number) {
	return smaller(feel.glass.fight.high, high * feel.glass.fight.tall)
}

type ZoneRect = {readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number}

// Where the walk and fight thumbs sit on the glass, respecting safe insets and handedness.
export function zonesOf(edges: Edges, options: {readonly leftHand: boolean}) {
	const usableWide = larger(1, edges.wide - edges.left - edges.right)
	const usableHigh = larger(1, edges.high - edges.low)
	const bottom = edges.high - edges.low
	const walkW = smaller(feel.glass.walk.wide, usableWide * feel.glass.walk.share)
	const walkH = smaller(feel.glass.walk.high, usableHigh * feel.glass.walk.tall)
	const fightW = smaller(feel.glass.fight.wide, usableWide * feel.glass.fight.share)
	const fightH = smaller(feel.glass.fight.high, usableHigh * feel.glass.fight.tall)
	const walk: ZoneRect = options.leftHand
		? {x0: edges.wide - edges.right - walkW, x1: edges.wide, y0: bottom - walkH, y1: bottom}
		: {x0: 0, x1: edges.left + walkW, y0: bottom - walkH, y1: bottom}
	return {
		fight: options.leftHand
			? ({x0: 0, x1: edges.left + fightW, y0: bottom - fightH, y1: bottom} satisfies ZoneRect)
			: ({x0: edges.wide - edges.right - fightW, x1: edges.wide, y0: bottom - fightH, y1: bottom} satisfies ZoneRect),
		walk
	}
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

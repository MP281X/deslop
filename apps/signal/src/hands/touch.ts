import {Array, Option} from 'effect'

import {FightFinger} from './fight-finger.ts'
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import {Glass} from './glass.ts'
import type {Edges} from './glass.ts'
import {LookFinger, View} from './look-finger.ts'
import {Stick, WalkFinger} from './walk-finger.ts'

// Thumbs and time in, words out. It runs without a page.
import {hand} from '#menu/settings.ts'
import {clamp, smaller} from '#rules/math.ts'

// Points from the bottom of the glass above which all of it turns the view, as does what lies between the two sides.
const LOWER = 340
// How far in from its left edge the glass walks.
const LEFT = 200
// How far in from its right edge it fights.
const RIGHT = 200
// Thumbs at once.
const MOST = 8

const ZONE = {Fight: 2, View: 3, Walk: 1} as const

export class Touch {
	readonly glass = new Glass()
	readonly stick = new Stick()
	readonly view = new View()
	fingers: readonly Finger[] = []

	resize(edges: Edges) {
		if (edges.wide !== this.glass.edges.wide || edges.high !== this.glass.edges.high) {
			for (const finger of this.fingers) finger.slip()
		}
		this.glass.edges = edges
	}

	private zoneOf(screenX: number, y: number) {
		const x = hand.left ? this.glass.edges.wide - screenX : screenX
		const left = smaller(LEFT, this.glass.edges.wide * 0.45)
		const right = smaller(RIGHT, this.glass.edges.wide * 0.5)
		if (y < this.glass.edges.high - smaller(LOWER, this.glass.edges.high * 0.46)) return ZONE.View
		if (x < left) return ZONE.Walk
		if (x > this.glass.edges.wide - right) return ZONE.Fight
		if (this.glass.edges.wide - left - right >= 60) return ZONE.View
		return x < this.glass.edges.wide * 0.47 ? ZONE.Walk : ZONE.Fight
	}

	find(id: number) {
		return Array.findFirst(this.fingers, finger => finger.id === id)
	}

	private get walks() {
		return Array.some(this.fingers, finger => finger.phase === Phase.Stick)
	}

	down(landing: Landing) {
		Option.map(this.find(landing.id), finger => {
			this.up({...landing, x: finger.x, y: finger.y}, {lost: true})
		})
		if (this.fingers.length === MOST) return
		const busy = Array.some(this.fingers, finger => finger.phase !== Phase.Stick && finger.phase !== Phase.Ignored)
		const walked = this.walks
		const finger = this.land(landing)
		this.fingers = Array.append(this.fingers, finger)
		if (finger.phase === Phase.Ask ? walked : finger.phase === Phase.Stick && busy) this.stick.pair(landing.at)
	}

	private land(landing: Landing) {
		if (landing.still) return new FightFinger(this.glass, landing)
		// The system's own swipe along the bottom.
		if (this.glass.edges.low > 0 && landing.y > this.glass.edges.high - this.glass.edges.low) {
			return new Finger(this.glass, landing)
		}
		const zone = this.zoneOf(landing.x, landing.y)
		if (zone === ZONE.View) return new LookFinger(this.glass, landing, this.view)
		if (zone === ZONE.Fight) return new FightFinger(this.glass, landing)
		// The palm behind the walking thumb.
		return this.walks ? new Finger(this.glass, landing) : new WalkFinger(this.glass, landing, this.stick)
	}

	move(point: Omit<Landing, 'still'>) {
		Option.map(this.find(point.id), finger => {
			finger.move(point.x, point.y, point.at)
		})
	}

	up(point: Omit<Landing, 'still'>, options: {readonly lost: boolean}) {
		Option.map(this.find(point.id), finger => {
			finger.lift(point.x, point.y, point.at, options)
			this.fingers = Array.filter(this.fingers, other => other !== finger)
		})
	}

	// Once a picture.
	tick(at: number) {
		const ms = clamp(at - this.glass.now, 0, 50)
		this.glass.now = at
		for (const finger of this.fingers) finger.tick(at)
		this.stick.tick(at, ms)
		this.view.tick(ms, {held: Array.some(this.fingers, finger => finger.phase === Phase.Look)})
	}

	// No finger is on the glass since then: one still known has lost its end.
	drop(since: number, at: number) {
		const lost = Array.filter(this.fingers, finger => !finger.still && finger.born < since)
		for (const finger of lost) this.up({at, id: finger.id, x: finger.x, y: finger.y}, {lost: true})
	}

	clear(at: number) {
		for (const finger of this.fingers) this.up({at, id: finger.id, x: 0, y: 0}, {lost: true})
		this.stick.forget()
		this.view.forget()
	}
}

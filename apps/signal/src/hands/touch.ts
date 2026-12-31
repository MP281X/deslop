import {Array, Option} from 'effect'

import {feel} from './feel.ts'
import {FightFinger} from './fight-finger.ts'
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import {Glass} from './glass.ts'
import type {Edges} from './glass.ts'
import {LookFinger, View} from './look-finger.ts'
import type {Ending} from './presses.ts'
import {Stick, WalkFinger} from './walk-finger.ts'

// Thumbs and time in, words out. It runs without a page.
import {hand} from '#menu/settings.ts'
import {clamp, smaller} from '#rules/math.ts'

// Thumbs at once.
const MOST = 8

const ZONE = {Fight: 2, View: 3, Walk: 1} as const

export class Touch {
	readonly glass = new Glass()
	readonly stick = new Stick()
	readonly view = new View()
	fingers: readonly Finger[] = []
	// When the page last had no finger on it.
	private emptied = Option.none<number>()

	resize(edges: Edges) {
		if (edges.wide !== this.glass.edges.wide || edges.high !== this.glass.edges.high) {
			for (const finger of this.fingers) finger.slip()
		}
		this.glass.edges = edges
	}

	private zoneOf(screenX: number, y: number) {
		const x = hand.left ? this.glass.edges.wide - screenX : screenX
		const left = smaller(feel.glass.left.far, this.glass.edges.wide * feel.glass.left.share)
		const right = smaller(feel.glass.right.far, this.glass.edges.wide * feel.glass.right.share)
		if (y < this.glass.edges.high - smaller(feel.glass.low.far, this.glass.edges.high * feel.glass.low.share)) {
			return ZONE.View
		}
		if (x < left) return ZONE.Walk
		if (x > this.glass.edges.wide - right) return ZONE.Fight
		if (this.glass.edges.wide - left - right >= 60) return ZONE.View
		return x < this.glass.edges.wide * 0.47 ? ZONE.Walk : ZONE.Fight
	}

	isView(at: {readonly x: number; readonly y: number}) {
		if (this.glass.edges.low > 0 && at.y > this.glass.edges.high - this.glass.edges.low) return false
		return this.zoneOf(at.x, at.y) === ZONE.View
	}

	find(id: number) {
		return Array.findFirst(this.fingers, finger => finger.id === id)
	}

	private get walks() {
		return Array.some(this.fingers, finger => finger.phase === Phase.Stick)
	}

	down(landing: Landing) {
		Option.map(this.find(landing.id), finger => {
			this.up({...landing, x: finger.x, y: finger.y}, 'taken')
		})
		if (this.fingers.length === MOST) return
		this.fingers = Array.append(this.fingers, this.land(landing))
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

	up(point: Omit<Landing, 'still'>, ending: typeof Ending.Type) {
		Option.map(this.find(point.id), finger => {
			finger.lift(point, ending)
			this.fingers = Array.filter(this.fingers, other => other !== finger)
		})
	}

	// Once a picture.
	tick(at: number) {
		this.emptied = Option.filter(this.emptied, since => {
			if (at - since <= 40) return true
			this.drop(since, at)
			return false
		})
		const ms = clamp(at - this.glass.now, 0, 50)
		this.glass.now = at
		for (const finger of this.fingers) finger.tick(at)
		this.stick.tick(ms)
		this.view.tick({held: Array.some(this.fingers, finger => finger.phase === Phase.Look)})
	}

	// No finger is on the glass: one still known after a while has lost its end.
	empty(since: number) {
		this.emptied = Option.some(since)
	}

	private drop(since: number, at: number) {
		const lost = Array.filter(this.fingers, finger => !finger.still && finger.born < since)
		for (const finger of lost) this.up({at, id: finger.id, x: finger.x, y: finger.y}, 'taken')
	}

	clear(at: number) {
		for (const finger of this.fingers) this.up({at, id: finger.id, x: 0, y: 0}, 'taken')
		this.stick.forget()
		this.view.forget()
	}
}

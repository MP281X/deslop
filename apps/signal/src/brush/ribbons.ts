// The strokes behind blades: who is cutting now, and which ones still break up.
import {Array, Option, Order} from 'effect'

import type {Cards} from './cards.ts'
import {Ribbon} from './ribbon.ts'
import type {Blade, Manner} from './ribbon.ts'
import {STROKES, Strip} from './strip.ts'

import type {Vec3} from '#rules/math.ts'

// Free ones first, then those that ended longest ago.
const BY_USE = Order.mapInput(Order.Number, (ribbon: Ribbon) =>
	ribbon.state === 'free' ? ribbon.left - 1e9 : ribbon.left
)

export class Ribbons {
	readonly strip = new Strip()
	private readonly cards: Cards
	private readonly ribbons = Array.makeBy(STROKES, () => new Ribbon())

	constructor(cards: Cards) {
		this.cards = cards
	}

	private of(owner: number) {
		return Array.findFirst(
			this.ribbons,
			ribbon => ribbon.owner === owner && (ribbon.state === 'growing' || ribbon.isSpent)
		)
	}

	// Call at every step while a blade cuts.
	cut(owner: number, blade: Blade, manner: Manner) {
		const known = this.of(owner)
		if (Option.exists(known, ribbon => ribbon.isSpent)) return
		Option.getOrElse(known, () => {
			const free = Array.min(this.ribbons, BY_USE)
			const found = this.cards.look(blade.to)
			free.begin({floor: found.spot.y, manner, owner, shine: found.shine})
			return free
		}).follow(blade, this.cards.time)
	}

	// And once it no longer does.
	end(owner: number) {
		for (const ribbon of Option.toArray(this.of(owner))) {
			ribbon.letGo(this.cards.time)
		}
	}

	turn(owner: number, manner: Manner, hold: number) {
		for (const ribbon of this.ribbons) {
			if (ribbon.owner === owner && ribbon.state === 'growing') ribbon.turn(manner, hold)
		}
	}

	// Those that stand still, before the clock goes on.
	rest() {
		for (const ribbon of this.ribbons) ribbon.rest(this.cards.time)
	}

	// Tells whether anything is to be seen.
	draw(eye: Vec3) {
		Array.forEach(this.ribbons, (ribbon, slot) => {
			if (ribbon.isGone(this.cards.time)) {
				ribbon.free()
				this.strip.hide(slot)
			} else if (ribbon.state !== 'free' && ribbon.write(this.strip, slot, this.cards.time, eye)) {
				this.strip.send(slot)
			}
		})
		return Array.some(this.ribbons, ribbon => ribbon.state !== 'free')
	}
}

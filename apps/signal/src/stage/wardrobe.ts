// The bodies of the enemies, sent for while whoever wears them is still out of sight.
import {Array, MutableHashMap, Option, pipe} from 'effect'

import {FOE_LOOK, lookOf} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Spot} from '#hands/lens.ts'
import type {Standing} from '#hands/subject.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {Encounter} from '#rules/land.ts'

// Metres at which a body is sent for, and at which it has to be here. Nobody is drawn beyond 120.
const ASKS = 260
const SEEN = 125

export class Wardrobe {
	private readonly encounters: readonly Encounter[]
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.make([FOE_LOOK, true] as readonly [Look, boolean])

	constructor(encounters: readonly Encounter[]) {
		this.encounters = encounters
	}

	private near(at: Pick<Spot, 'x' | 'z'>, metres: number) {
		return pipe(
			this.encounters,
			Array.filter(fight => Math.hypot(fight.at.x - at.x, fight.at.z - at.z) < metres),
			Array.map(fight => lookOf(ENEMY_KINDS[fight.kind] ?? ENEMY_KINDS[0]))
		)
	}

	// What nobody has sent for yet, once.
	asks(at: Pick<Spot, 'x' | 'z'>, standing: readonly Standing[]) {
		const looks = pipe(
			this.near(at, ASKS),
			Array.appendAll(
				Array.map(
					Array.filter(standing, one => one.body.kind.foe),
					one => lookOf(one.body.kind)
				)
			),
			Array.filter(look => !MutableHashMap.has(this.bodies, look)),
			Array.dedupe
		)
		for (const look of looks) MutableHashMap.set(this.bodies, look, false)
		return looks
	}

	arrives(look: Look) {
		MutableHashMap.set(this.bodies, look, true)
	}

	// It did not come: the next picture asks again.
	loses(look: Look) {
		MutableHashMap.remove(this.bodies, look)
	}

	ready(at: Pick<Spot, 'x' | 'z'>) {
		return Array.every(this.near(at, SEEN), look => Option.contains(MutableHashMap.get(this.bodies, look), true))
	}
}

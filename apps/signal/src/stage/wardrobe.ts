// The bodies of the enemies, sent for while whoever wears them is still out of sight.
import {Array, MutableHashMap, Option, pipe} from 'effect'

import {FOE_LOOK, LOOKS} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Standing} from '#hands/subject.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {Encounter} from '#rules/land.ts'

// Metres at which a body is sent for.
const ASKS = 260

type Place = {readonly x: number; readonly z: number}

export class Wardrobe {
	private readonly encounters: readonly Encounter[]
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.fromIterable<Look, boolean>([[FOE_LOOK, true]])

	constructor(encounters: readonly Encounter[]) {
		this.encounters = encounters
	}

	private near(at: Place, metres: number) {
		return pipe(
			this.encounters,
			Array.filter(fight => Math.hypot(fight.at.x - at.x, fight.at.z - at.z) < metres),
			Array.map(fight => LOOKS[(ENEMY_KINDS[fight.kind] ?? ENEMY_KINDS[0]).name])
		)
	}

	// What nobody has sent for yet, once.
	asks(at: Place, standing: readonly Standing[]) {
		const looks = pipe(
			this.near(at, ASKS),
			Array.appendAll(
				pipe(
					standing,
					Array.filter(one => one.body.kind.foe),
					Array.map(one => LOOKS[one.body.kind.name])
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

	// Nobody is drawn beyond 120 metres.
	ready(at: Place) {
		return Array.every(this.near(at, 125), look => pipe(this.bodies, MutableHashMap.get(look), Option.contains(true)))
	}
}

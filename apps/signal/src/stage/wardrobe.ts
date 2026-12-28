// The bodies of the enemies, sent for while whoever wears them is still out of sight.
import {Array, Effect, Exit, MutableHashMap, Option, pipe} from 'effect'

import {FOE_LOOK, looksOf} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Standing} from '#hands/subject.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {Encounter} from '#rules/land.ts'
import {LEASH} from '#rules/many.ts'

// Metres at which a body is sent for.
const ASKS = 260

export type Place = {readonly x: number; readonly z: number}

export class Wardrobe<E> {
	private readonly load: (look: Look) => Effect.Effect<unknown, E>
	private readonly encounters: readonly Encounter[]
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.fromIterable<Look, boolean>([[FOE_LOOK, true]])

	constructor(encounters: readonly Encounter[], load: (look: Look) => Effect.Effect<unknown, E>) {
		this.load = load
		this.encounters = encounters
	}

	// Who may be within so many metres, for he follows a friend a little way off his ground.
	private near(at: Place, metres: number) {
		return pipe(
			this.encounters,
			Array.filter(fight => Math.hypot(fight.at.x - at.x, fight.at.z - at.z) < metres + fight.radius + LEASH),
			Array.flatMap(fight => looksOf((ENEMY_KINDS[fight.kind] ?? ENEMY_KINDS[0]).name))
		)
	}

	// What nobody has sent for yet, once. What did not come is asked for again in the next picture.
	asks(at: Place, standing: readonly Standing[]) {
		const looks = pipe(
			this.near(at, ASKS),
			Array.appendAll(
				pipe(
					standing,
					Array.filter(one => one.body.kind.foe),
					Array.flatMap(one => looksOf(one.body.kind.name))
				)
			),
			Array.filter(look => !MutableHashMap.has(this.bodies, look)),
			Array.dedupe
		)
		for (const look of looks) MutableHashMap.set(this.bodies, look, false)
		return Array.map(looks, look =>
			Effect.onExit(this.load(look), exit =>
				Effect.sync(() => {
					if (Exit.isSuccess(exit)) MutableHashMap.set(this.bodies, look, true)
					else MutableHashMap.remove(this.bodies, look)
				})
			)
		)
	}

	// Nobody is drawn beyond 120 metres.
	ready(at: Place) {
		return Array.every(this.near(at, 120), look => pipe(this.bodies, MutableHashMap.get(look), Option.contains(true)))
	}
}

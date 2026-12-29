import {Array, Effect, Exit, MutableHashMap, Option, pipe} from 'effect'

import {FOE_LOOK, PAVING_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
// The bodies of the enemies, sent for while whoever wears them is still out of sight.
import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import {enemyAt} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import type {Encounter} from '#rules/land.ts'

function looksOf(name: KindName) {
	const look = ROSTER[name].look
	return name === 'doorman' ? [look, PAVING_LOOK] : [look]
}

export class Wardrobe<E> {
	private readonly local: readonly Look[]
	private readonly load: (look: Look) => Effect.Effect<unknown, E>
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.fromIterable<Look, boolean>([[FOE_LOOK, true]])

	constructor(encounters: readonly Encounter[], load: (look: Look) => Effect.Effect<unknown, E>) {
		this.load = load
		this.local = Array.flatMap(encounters, fight => looksOf(enemyAt(fight.kind).name))
	}

	// What nobody has sent for yet, once. What did not come is asked for again in the next picture.
	asks(standing: readonly Standing[]) {
		const looks = pipe(
			this.local,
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

	ready() {
		return Array.every(this.local, look => pipe(this.bodies, MutableHashMap.get(look), Option.contains(true)))
	}
}

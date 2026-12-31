// The bodies of the enemies, sent for while whoever wears them is still out of sight.
import {Array, Effect, MutableHashMap, Option, pipe} from 'effect'
import type {Cause} from 'effect'

import {LATER, Retries, takeTurn} from './retries.ts'

import {FOE_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import type {Encounter} from '#rules/encounter.ts'
import type {KindName} from '#rules/kinds.ts'

export type WardrobeOptions<E, R> = {
	// Hears that a body the opening waits for will not come.
	readonly gone: (cause: Cause.Cause<E>) => void
	readonly load: (look: Look) => Effect.Effect<unknown, E>
	// Loads the page anew if the server has another version by now.
	readonly renew: Effect.Effect<void, never, R>
}

function looksOf(name: KindName) {
	const role = ROSTER[name]
	return [role.look, ...role.also]
}

export class Wardrobe<E, R> {
	private readonly local: readonly Look[]
	private readonly on: WardrobeOptions<E, R>
	private readonly retries = new Retries(LATER)
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.fromIterable<Look, boolean>([[FOE_LOOK, true]])

	constructor(encounters: readonly Encounter[], options: WardrobeOptions<E, R>) {
		this.on = options
		this.local = Array.flatMap(encounters, fight => Array.flatMap(fight.population, looksOf))
	}

	// What nobody has sent for yet, once.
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
			this.on.load(look).pipe(
				Effect.andThen(
					Effect.sync(() => {
						this.retries.works()
						MutableHashMap.set(this.bodies, look, true)
					})
				),
				Effect.tapCause(cause => Effect.logWarning('Figure load failed', cause)),
				Effect.catchCause(cause => this.fails(look, cause))
			)
		)
	}

	// Whoever came later is seen once his body is there after all: after a while it is asked for again.
	private fails(look: Look, cause: Cause.Cause<E>) {
		if (Array.contains(this.local, look)) return Effect.sync(() => this.on.gone(cause))
		return Effect.andThen(
			takeTurn(this.retries, this.on.renew),
			Effect.sync(() => MutableHashMap.remove(this.bodies, look))
		)
	}

	ready() {
		return Array.every(this.local, look => pipe(this.bodies, MutableHashMap.get(look), Option.contains(true)))
	}
}

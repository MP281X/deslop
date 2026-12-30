import {Array, Effect, Function, MutableHashMap, Number, Option, pipe} from 'effect'
import type {Cause} from 'effect'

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
	// Hears that a body the opening waits for will not come.
	private readonly onGone: (cause: Cause.Cause<E>) => void
	private readonly failures = MutableHashMap.empty<Look, number>()
	// The ones sent for, and whether they are here. The first enemy's comes with the page.
	private readonly bodies = MutableHashMap.fromIterable<Look, boolean>([[FOE_LOOK, true]])

	constructor(
		encounters: readonly Encounter[],
		load: (look: Look) => Effect.Effect<unknown, E>,
		onGone: (cause: Cause.Cause<E>) => void
	) {
		this.load = load
		this.onGone = onGone
		this.local = Array.flatMap(encounters, fight => looksOf(enemyAt(fight.kind).name))
	}

	// What nobody has sent for yet, once. What did not come is asked for again in the next picture, three times in all.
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
			this.load(look).pipe(
				Effect.tap(() => Effect.sync(() => MutableHashMap.set(this.bodies, look, true))),
				Effect.tapCause(cause => Effect.sync(() => this.fail(look, cause)))
			)
		)
	}

	private fail(look: Look, cause: Cause.Cause<E>) {
		const failures = pipe(
			this.failures,
			MutableHashMap.get(look),
			Option.match({onNone: Function.constant(1), onSome: Number.increment})
		)
		MutableHashMap.set(this.failures, look, failures)
		if (failures < 3) MutableHashMap.remove(this.bodies, look)
		else if (Array.contains(this.local, look)) this.onGone(cause)
	}

	ready() {
		return Array.every(this.local, look => pipe(this.bodies, MutableHashMap.get(look), Option.contains(true)))
	}
}

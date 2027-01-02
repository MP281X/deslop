import {Array, Function, Number} from 'effect'

import type {ActorView} from './actor.ts'
import type {Game} from './game.ts'
// Whom one phone replays: whole fights only, so that nothing it works out depends on somebody it does not have.
import {f64, u32} from './math.ts'
import {ACTORS, FRIENDS, HZ} from './wire.ts'

// Metres within which two are in one fight, and within which a friend counts for an enemy's life.
const CLOSE = 6
const COUNTS = 22
// Metres a phone sees, matching the 120 m draw horizon plus 10 m fade band.
export const SEEN = 130
// Steps for which somebody stays after he has gone out of it.
const HOLD = 2 * HZ

type Scene = {readonly game: Game; readonly targets: readonly number[]}

function squared(a: ActorView, b: ActorView) {
	return (a.x - b.x) ** 2 + (a.z - b.z) ** 2
}

function linked(scene: Scene, one: number, other: number) {
	const a = scene.game.v[one]
	const b = scene.game.v[other]
	if (a?.on !== true || b?.on !== true) return false
	const far = squared(a, b)
	if (far <= CLOSE * CLOSE || scene.targets[one] === other || scene.targets[other] === one) return true
	return one < FRIENDS !== other < FRIENDS && far <= COUNTS * COUNTS
}

// Who lies down gets up beside others, or all together: that needs everybody.
function spread(scene: Scene, inside: readonly boolean[]): readonly boolean[] {
	const everybody = Array.some(inside, (isIn, slot) => isIn && slot < FRIENDS && scene.game.v[slot]?.dead === true)
	const wider = Array.map(inside, (isIn, slot) => {
		if (isIn || scene.game.v[slot]?.on !== true) return isIn
		return everybody || Array.some(inside, (other, nth) => other && linked(scene, nth, slot))
	})
	return Array.every(wider, (isIn, slot) => isIn === inside[slot]) ? inside : spread(scene, wider)
}

// Another one in the same place is another number.
function whoIs(game: Game, slot: number) {
	return Number.increment(u32(game.m.born, slot))
}

export class Sight {
	// 0 for nobody, else who it is: a new one in an old place is news too.
	private has: readonly number[] = Array.makeBy(ACTORS, Function.constant(0))
	private next = this.has
	private revision = 0
	private readonly until = new Float64Array(ACTORS)

	sees(slot: number) {
		return (this.has[slot] ?? 0) > 0
	}

	forget() {
		this.has = Array.map(this.has, Function.constant(0))
	}

	// What it should have now, and whether that is anything new.
	look(game: Game, observer: number) {
		const scene = {game, targets: Array.makeBy(ACTORS, slot => game.m.target(slot))}
		const self = game.v[observer]
		const fights = spread(
			scene,
			Array.map(game.v, view => self?.on === true && view.on && squared(self, view) <= SEEN * SEEN)
		)
		Array.forEach(fights, (isIn, slot) => {
			if (isIn) this.until[slot] = game.m.tick + HOLD
		})
		const whole = spread(
			scene,
			Array.map(
				fights,
				(isIn, slot) =>
					isIn ||
					(self?.on === true &&
						game.v[slot]?.on === true &&
						this.has[slot] === whoIs(game, slot) &&
						f64(this.until, slot) > game.m.tick)
			)
		)
		this.next = Array.map(whole, (isIn, slot) => (isIn ? whoIs(game, slot) : 0))
		const changed = this.revision !== game.fort.revision
		this.revision = game.fort.revision
		return changed || Array.some(this.next, (who, slot) => who !== this.has[slot])
	}

	take() {
		this.has = this.next
	}
}

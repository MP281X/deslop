// The other players of Dev mode. Each asks of a step what a thumb could ask, so that they run, strike and fly by the
// same rules as everybody.
import {Array, Function, Number, Option, Schema, String, pipe} from 'effect'

import {Aim} from '#hands/aim.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {Game} from '#rules/game.ts'
import {smaller, wrap} from '#rules/math.ts'
import {FRIENDS, HZ, Word} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'

// Metres at which a blade reaches.
const REACH = 2.2
// Steps from one cut to the next, and from one throw of the hook to the next.
const CUTS = 46
const THROWS = 3 * HZ
const EIGHTHS = Array.makeBy(8, nth => (nth * Math.PI) / 4)

export const Doing = Schema.Literals(['walk', 'fight', 'hook'])

function away(a: Fighter, b: Fighter) {
	return Math.hypot(a.place.x - b.place.x, a.place.z - b.place.z)
}

function goTo(input: ActorInput, me: Fighter, to: {readonly near: number; readonly x: number; readonly z: number}) {
	const out: ActorInput = input
	const dx = to.x - me.place.x
	const dz = to.z - me.place.z
	const far = Math.hypot(dx, dz)
	const pace = far < to.near ? 0 : smaller(1, 0.25 + far * 0.3) / far
	out.x = dx * pace
	out.z = dz * pace
}

export class Mate {
	readonly slot: number
	private aim = Option.none<{readonly eye: Aim; readonly me: Fighter}>()
	private readonly game: Game
	// The blow he has already answered.
	private met = Option.none<Fighter['act']>()

	constructor(game: Game, slot: number) {
		this.game = game
		this.slot = slot
	}

	private foe(slot: number) {
		return this.game.m.on[slot] === 1 ? this.game.m.fighter(slot) : Option.none()
	}

	private nearest(me: Fighter) {
		return pipe(
			Array.range(FRIENDS, Number.decrement(this.game.v.length)),
			Array.flatMap(slot => Option.toArray(this.foe(slot))),
			Array.filter(foe => !foe.dead),
			Array.reduce(Option.none<Fighter>(), (best, foe) =>
				Option.exists(best, one => away(one, me) <= away(foe, me)) ? best : Option.some(foe)
			)
		)
	}

	ask(input: ActorInput, lead: Fighter, doing: typeof Doing.Type) {
		const out: ActorInput = input
		out.clear()
		Option.map(this.foe(this.slot), me => {
			const tick = this.game.m.tick + this.slot * 31
			if (doing === 'hook' && tick % THROWS === 0 && this.throws(out, me, tick)) return
			Option.match(doing === 'walk' ? Option.none<Fighter>() : this.nearest(me), {
				onNone: () => {
					this.stroll(out, me, lead, tick)
					if (doing === 'fight' && tick % (2 * CUTS) === 0) out.word = Word.Cut
				},
				onSome: foe => {
					this.fight(out, me, foe, tick)
				}
			})
		})
	}

	// Round whoever leads, each on his own ring.
	private stroll(input: ActorInput, me: Fighter, lead: Fighter, tick: number) {
		const angle = this.slot * 0.9 + (tick / HZ) * 0.22 * (this.slot % 2 === 0 ? 1 : -1)
		const ring = 2.4 + (this.slot % 3) * 1.1
		goTo(input, me, {near: 0.4, x: lead.place.x + Math.sin(angle) * ring, z: lead.place.z + Math.cos(angle) * ring})
	}

	private fight(input: ActorInput, me: Fighter, foe: Fighter, tick: number) {
		const out: ActorInput = input
		out.lock = foe.slot
		goTo(out, me, {near: REACH, x: foe.place.x, z: foe.place.z})
		if (
			foe.foe === me &&
			String.isNonEmpty(foe.act.def.warn) &&
			foe.act.t > foe.act.def.bite[0] - 0.2 &&
			!Option.contains(this.met, foe.act)
		) {
			this.met = Option.some(foe.act)
			// Two in three get out of its way.
			if (tick % 3 > 0) {
				out.word = Word.Dodge
				out.way = me.toward + Math.PI / 2
			}
		} else if (away(foe, me) < REACH + 0.6 && tick % CUTS === 0) {
			out.word = Word.Cut
		}
	}

	private eyeOf(me: Fighter) {
		return pipe(
			this.aim,
			Option.filter(aim => aim.me === me),
			Option.getOrElse(() => {
				// Nobody pulls the one who plays: he is looking at something.
				const made = {eye: new Aim(me, this.game.land, slot => (slot === 0 ? Option.none() : this.foe(slot))), me}
				this.aim = Option.some(made)
				return made
			})
		).eye
	}

	// At the first friend, enemy or ring he finds, each time from another side of him.
	private throws(input: ActorInput, me: Fighter, tick: number) {
		const out: ActorInput = input
		const eye = this.eyeOf(me)
		return pipe(
			EIGHTHS,
			Array.findFirst(turn =>
				eye.find({eye: me.rig.head.at, pitch: 0.25, shows: Function.constTrue, yaw: wrap(tick * 0.7 + turn)})
			),
			Option.match({
				onNone: Function.constFalse,
				onSome: mark => {
					out.word = Word.Hook
					out.who = mark.who
					return true
				}
			})
		)
	}
}

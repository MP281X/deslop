import {Array, Number, Option, Predicate} from 'effect'

import {bone} from './bone.ts'
import {PerBody, Recent} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Floor} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import type {Pose} from '#figure/pose.ts'
// Water runs through the stones of the Falls sentinel and drips from them. It stops for a beat before a stamp, then all
// that it held back falls at once.
import {ROSTER} from '#figure/roster.ts'
import type {Act} from '#rules/act.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const DRIPS = VALUES.drips

class Drop {
	readonly at = new Vec()
	born = -Infinity
	// Seconds until it is down, and the ground there.
	falls = 0
	ground = 0
	seed = 0
}

// What is due before the next one falls, in seconds.
class Spring {
	private due = 0

	// How many leave him now. What it holds back is still due.
	runs(act: Act, dt: number) {
		const winds = act.t < act.def.touch
		this.due = smaller(this.due + dt, DRIPS.pent)
		if (act.name === DRIPS.stops && winds) return 0
		const each = act.name === DRIPS.fills.move && winds ? DRIPS.fills.each : DRIPS.each
		const count = Math.floor(this.due / each)
		this.due -= count * each
		return count
	}
}

export class Drips implements FightEffect {
	private readonly drops = new Recent(40, () => new Drop())
	private readonly springs = new PerBody(() => new Spring())
	private readonly floor: Floor
	private readonly pen: Pen
	private readonly at = new Vec()
	private readonly way = new Vec()
	constructor(kit: Kit) {
		this.floor = kit.floor
		this.pen = kit.pen
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (
				ROSTER[one.body.kind.name].drips &&
				!one.body.dead &&
				!frame.calm &&
				one.body.place.distance(this.pen.eye) < DRIPS.far
			) {
				Option.map(frame.pose(one.nth), pose => {
					forRange(0, this.springs.of(one.body).runs(one.body.act, frame.seconds), () => {
						this.leave(pose, frame.wall)
					})
				})
			}
		}
		for (const drop of this.drops.all) {
			const t = frame.wall - drop.born
			if (t < drop.falls) this.fall(drop, t)
			else if (t < drop.falls + DRIPS.fades) this.splash(drop, (t - drop.falls) / DRIPS.fades)
		}
	}

	private leave(pose: Pose, wall: number) {
		const drop = this.drops.next()
		drop.seed = grain(0.37, this.drops.count)
		const lip = DRIPS.lips[Math.floor(grain(drop.seed, 1) * DRIPS.lips.length)]
		if (Predicate.isUndefined(lip)) return
		const [x, y, z] = lip.at
		bone(pose.pieces, lip.bone, this.at.put(x + (grain(drop.seed, 2) - 0.5) * 2 * DRIPS.scatter, y, z), drop.at)
		drop.ground = smaller(drop.at.y, this.floor.height(drop.at.x, drop.at.z, drop.at.y))
		drop.falls = Math.sqrt((drop.at.y - drop.ground) / DRIPS.falls)
		drop.born = wall
	}

	// Longer the faster it falls.
	private fall(drop: Drop, t: number) {
		const long = within(DRIPS.long, t / drop.falls)
		this.at.set(drop.at)
		this.at.y = larger(drop.ground, drop.at.y - DRIPS.falls * t * t)
		this.pen.choose(ink(MARK.brush, DYE.shade, DYE.ink), drop.seed, DRIPS.lift)
		this.pen.dart(this.at, this.way.put(0, long, 0), DRIPS.width, 0.25)
	}

	private splash(drop: Drop, share: number) {
		this.pen.choose(ink(MARK.line, DYE.shade), drop.seed, DRIPS.lift)
		this.pen.fade(share * share)
		for (const nth of Array.range(0, 2)) {
			const angle = drop.seed * 6 + nth * 2.1
			const far = within(DRIPS.splash.long, share)
			this.at.put(drop.at.x, drop.ground + 0.02, drop.at.z)
			this.way.put(Math.sin(angle), Number.subtract(0.6, share), Math.cos(angle)).scale(far)
			this.pen.dart(this.at.add(this.way, 0.4), this.way, DRIPS.splash.width, 0.6)
		}
	}
}

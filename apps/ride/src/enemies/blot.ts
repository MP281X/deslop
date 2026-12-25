// A blot of ink. It hops round into your sight, crouches, goes red and leaps where you stand. Roll through it, cut it back or step aside: then it lies flat for a moment and takes double.
import {Number, Option, String} from 'effect'

import type {EnemySpec} from './enemy.ts'

import {Foe, farTo} from '#rules/foe.ts'
import type {Danger} from '#rules/foe.ts'
import {clamp, fx, fz, hyp2, wrap} from '#rules/math.ts'
import type {Fighter, Sim} from '#rules/sim.ts'

const TELL = 0.78
// Half as wide as whoever it leaps at.
const BODY = 0.42

class Blot extends Foe {
	private tries = 0
	private readonly wake: number

	constructor(sim: Sim, id: number) {
		// oxlint-disable-next-line @typescript-eslint/no-use-before-define -- The spec below names this class; both exist before anybody makes one.
		super(sim, id, BLOT)
		this.wake = sim.R() * 0.6
	}

	override get danger() {
		if (!this.attacks || this.done) return Option.none<Danger>()
		const isIn = this.s === 'leap'
		return Option.some<Danger>({
			fill: isIn ? 1 : clamp(this.t / TELL),
			from: 0.2,
			hot: isIn,
			k: 'lane',
			long: this.far + 0.75,
			wide: this.r + BODY,
			x: isIn ? this.from[0] : this.x,
			y: this.y,
			yaw: this.yaw,
			z: isIn ? this.from[1] : this.z
		})
	}

	override parried(by: Fighter) {
		const a = Math.atan2(this.x - by.x, this.z - by.z)
		this.go('dazed')
		this.done = true
		this.vx = fx(a) * 10
		this.vz = fz(a) * 10
		this.vy = 4.2
		this.ground = false
		this.loses(2 * by.help)
	}

	protected override think(dt: number, prey: Option.Option<Fighter>) {
		const to = Option.match(prey, {onNone: () => this.yaw, onSome: p => Math.atan2(p.x - this.x, p.z - this.z)})
		if (this.s === 'wait') this.waits(dt, prey, to)
		else if (this.s === 'tell') this.tells(dt, prey, to)
		else if (this.s === 'leap') this.leaps()
		else this.recovers(dt)
	}

	private recovers(dt: number) {
		if (this.s === 'flat') {
			this.slow(10, dt)
			// Flat this long, then up again.
			if (this.t > 0.95) this.go('wait')
			return
		}
		if (this.s !== 'hop') this.slow(this.ground ? 6 : 0.5, dt)
		const nonDazed = this.s === 'hop' ? 0.1 : 0.42
		if (!this.ground || this.t < (this.s === 'dazed' ? 1 : nonDazed)) return
		this.go('wait')
		this.t = 0.32 - this.wake * 0.3
	}

	private waits(dt: number, prey: Option.Option<Fighter>, to: number) {
		this.slow(9, dt)
		if (!this.ground) return
		this.turn(to, 6, dt)
		if (this.t < 0.55 + this.wake) return
		Option.map(prey, p => {
			const far = farTo(this, prey)
			const isSeen = Math.abs(wrap(to + Math.PI - Option.getOrElse(p.eye, () => p.yaw))) < 0.95
			if (far < 3.1 && (isSeen || this.tries > 2) && Math.abs(p.y - this.y) < 1.6 && this.sim.mayAttack(this)) {
				this.tries = 0
				this.go('tell')
				this.sim.say('tell', {who: this})
				return
			}
			this.hops(p, far, to, {isSeen})
		})
	}

	// Round into sight, never straight at somebody.
	private hops(p: Fighter, far: number, to: number, options: {readonly isSeen: boolean}) {
		if (far < 4) this.tries = Number.increment(this.tries)
		const eye = Option.getOrElse(p.eye, () => p.yaw)
		const side = wrap(to + Math.PI - eye)
		const lane = this.id % 2 === 1 ? 0.5 : -0.5
		const way = eye + (options.isSeen ? side + lane : Math.sign(side) * 0.8)
		const ring = far > 6 ? 0 : 2.3
		const x = p.x + fx(way) * ring - this.x
		const z = p.z + fz(way) * ring - this.z
		const long = Number.max(0.01, hyp2(x, z))
		const v = Number.min(far > 6 ? 5.2 : 4.2, long * 2.6)
		this.go('hop')
		this.vx = (x / long) * v
		this.vz = (z / long) * v
		this.vy = 3.7
		this.ground = false
		this.squash = 5
	}

	private tells(dt: number, prey: Option.Option<Fighter>, to: number) {
		this.slow(12, dt)
		if (this.t < 0.55) this.turn(to, 9, dt)
		if (Number.between(this.t, {maximum: 0.6, minimum: 0.16})) {
			this.vx = -fx(this.yaw) * 1.1
			this.vz = -fz(this.yaw) * 1.1
		}
		if (this.t < 0.62) this.far = clamp(farTo(this, prey), 1.2, 3.8)
		if (this.t <= TELL) return
		this.go('leap')
		this.squash = 9
		this.vx = (fx(this.yaw) * this.far) / 0.42
		this.vz = (fz(this.yaw) * this.far) / 0.42
		this.vy = 4.6
		this.ground = false
		this.sim.say('leap', {who: this})
	}

	private leaps() {
		if (this.t > 0.08) {
			for (const p of this.sim.people) {
				if (
					!this.done &&
					hyp2(p.x - this.x, p.z - this.z) < this.r + BODY &&
					this.y < p.y + 1.5 &&
					this.y + this.h > p.y
				) {
					this.reaches(p)
				}
			}
		}
		if (!this.ground || this.s !== 'leap') return
		this.vx = 0
		this.vz = 0
		this.go('flat')
		this.sim.say('flat', {who: this})
	}

	private reaches(p: Fighter) {
		const how = p.meets(this)
		if (String.isEmpty(how)) return
		if (how === 'parry') {
			this.parried(p)
			return
		}
		this.done = true
		if (how === 'hurt') {
			this.vx *= -0.35
			this.vz *= -0.35
		}
	}
}

export const BLOT: EnemySpec = {hp: 6, id: 'blot', make: (sim, id) => new Blot(sim, id), name: 'Blot', respawn: 15}

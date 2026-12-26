// A small enemy: a body that falls, is pushed and stops at walls, and what the ink round it is worth. What one kind does stands in its own file under enemies/.
import {Array, Function, Number, Option, Schema, Tuple, pipe} from 'effect'

import type {Capsule} from './hits.ts'
import {clamp, damp, fx, fz, hyp2, wrap} from './math.ts'
import type {Vec3} from './math.ts'
import type {Fighter, Sim} from './sim.ts'

import type {EnemySpec} from '#enemies/enemy.ts'
import {HALF} from '#places/place.ts'
import type {FoeState} from '#room/shared.ts'

export type FoeSyncMark = {
	readonly far: number
	readonly hp: number
	readonly s: FoeState
	readonly t: number
	readonly vx: number
	readonly vy: number
	readonly vz: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

// A blade in it: where, which way, and how heavy.
export type Struck = {readonly at: Vec3; readonly dir: Vec3; readonly power: number}

const Shape = Schema.Literals(['disc', 'lane', 'wedge'])

// What a blow will cover on the ground. fill: 0 to 1 until it lands.
export type Danger = {
	readonly fill: number
	readonly from: number
	readonly hot: boolean
	readonly k: typeof Shape.Type
	readonly long: number
	readonly wide: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export abstract class Foe {
	readonly h: number = 0.8
	readonly id: number
	readonly r: number = 0.44
	readonly sim: Sim
	readonly spec: EnemySpec
	back = 0
	done = false
	far = 2
	// Where it began what it does.
	from: readonly [number, number] = [0, 0]
	ground = true
	hp: number
	s: FoeState = 'away'
	// Pressed flat below 0, drawn long above it, and how fast that changes.
	squash = 0
	squashed = 0
	t = 0
	vx = 0
	vy = 0
	vz = 0
	x: number
	y = 0
	yaw = 0
	z: number

	constructor(sim: Sim, id: number, spec: EnemySpec) {
		this.sim = sim
		this.id = id
		this.spec = spec
		this.hp = spec.hp
		this.x = id % 2 === 1 ? 9 : -9
		this.z = -9 + (id - 8) * 3
		this.start()
	}

	start() {
		this.go('away')
		this.back = 6 + (this.id - 8) * 3
		this.hp = this.spec.hp
	}

	get isHere() {
		return this.s !== 'away'
	}

	get attacks() {
		return this.s === 'tell' || this.s === 'leap'
	}

	// Nobody bumps into one that is in the air at them.
	get isSolid() {
		return this.isHere && this.s !== 'leap' && this.s !== 'hurt'
	}

	abstract get danger(): Option.Option<Danger>

	protected abstract think(dt: number, prey: Option.Option<Fighter>): void

	abstract parried(by: Fighter): void

	protected go(state: FoeState) {
		this.s = state
		this.from = [this.x, this.z]
		this.t = 0
		this.done = false
	}

	protected slow(rate: number, dt: number) {
		this.vx = damp(this.vx, 0, rate, dt)
		this.vz = damp(this.vz, 0, rate, dt)
	}

	protected turn(to: number, rate: number, dt: number) {
		this.yaw = wrap(this.yaw + wrap(to - this.yaw) * (1 - Math.exp(-rate * dt)))
	}

	body() {
		return {
			a: [this.x, this.y + this.r, this.z],
			b: [this.x, this.y + Number.max(this.r, this.h - this.r) + 0.01, this.z],
			r: this.r
		} satisfies Capsule
	}

	live(dt: number) {
		this.t += dt
		if (!this.sim.boss.alive || this.sim.boss.s === 'wait') {
			if (this.isHere) this.leave()
			return
		}
		if (!this.isHere) {
			this.back -= dt
			if (this.back < 0 && this.sim.boss.s !== 'turn') this.comes()
			return
		}
		const prey = this.prey()
		// It cannot climb out of a hole: it seeps away and drops in anew, where people are.
		if (this.ground && Option.exists(prey, p => this.sim.groundAt(p.x, p.z) - this.y > 1.5)) {
			this.leave()
			this.back = 1.5
			return
		}
		this.think(dt, prey)
		this.carry(dt)
		this.springBack(dt)
	}

	// Between two messages of the server it goes on as it went.
	coast(dt: number) {
		this.t += dt
		if (!this.isHere) return
		this.carry(dt)
		this.springBack(dt)
	}

	apply(mark: FoeSyncMark) {
		const was: FoeState = this.s
		// Near and doing the same, it is only nudged there.
		const k = hyp2(mark.x - this.x, mark.z - this.z) < 1.2 && was === mark.s ? 0.4 : 1
		this.x += (mark.x - this.x) * k
		this.y += (mark.y - this.y) * k
		this.z += (mark.z - this.z) * k
		this.yaw = wrap(this.yaw + wrap(mark.yaw - this.yaw) * k)
		this.vx = mark.vx
		this.vy = mark.vy
		this.vz = mark.vz
		this.far = mark.far
		this.hp = mark.hp
		this.s = mark.s
		this.t = mark.t
		if (was === mark.s) return
		this.from = [mark.x - mark.vx * mark.t, mark.z - mark.vz * mark.t]
		if (mark.s === 'away') this.sim.say('gone', {v: {at: [this.x, this.y + 0.4, this.z]}, who: this})
		else this.sim.say(was === 'away' ? 'comes' : mark.s, {who: this})
		this.squash = mark.s === 'leap' || mark.s === 'hop' ? 7 : this.squash
	}

	struck(by: Fighter, blow: Struck) {
		const isBig = blow.power > 1
		const isOpen = this.s === 'flat' || this.s === 'dazed'
		this.vx = blow.dir[0] * (isBig ? 9 : 3.2)
		this.vz = blow.dir[2] * (isBig ? 9 : 3.2)
		this.squash = isBig ? -9 : -6
		if (isBig) this.vy = 3.4
		if (this.loses(blow.power * (isOpen ? 2 : 1) * by.help) && (this.s !== 'leap' || isBig)) this.go('hurt')
	}

	// Somebody landed on it.
	trod(by: Fighter) {
		this.squash = -9
		this.vx = 0
		this.vz = 0
		if (this.loses(by.help) && this.s !== 'leap') this.go('flat')
	}

	// Still here afterwards?
	protected loses(n: number) {
		this.hp = Number.max(0, this.hp - n)
		if (this.hp <= 0) this.leave()
		return this.hp > 0
	}

	private leave() {
		this.sim.say('gone', {v: {at: [this.x, this.y + 0.4, this.z]}, who: this})
		this.go('away')
		this.back = this.spec.respawn + this.sim.R() * 5
	}

	private comes() {
		const alive = Array.filter(this.sim.people, p => p.s !== 'down')
		Option.map(Option.fromNullishOr(alive[Math.floor(this.sim.R() * alive.length)]), near => {
			const a = Math.atan2(near.x - this.sim.boss.x, near.z - this.sim.boss.z) + (this.sim.R() < 0.5 ? -1.4 : 1.4)
			const places = Array.makeBy(8, i => {
				const way = a + (i * Math.PI) / 4
				return Tuple.make(
					clamp(near.x + fx(way) * 5, Number.increment(-HALF), Number.decrement(HALF)),
					clamp(near.z + fz(way) * 5, Number.increment(-HALF), Number.decrement(HALF))
				)
			})
			this.y = 0
			// Not into a pillar, nor into a hole beside them.
			const low = this.sim.groundAt(near.x, near.z) - 1.5
			const at = pipe(
				places,
				Array.findFirst(one => !this.isBlocked(one[0], one[1]) && this.sim.groundAt(one[0], one[1]) > low),
				Option.getOrElse(() => places[0])
			)
			this.x = at[0]
			this.z = at[1]
			this.y = this.sim.groundAt(this.x, this.z) + 3
			this.vx = 0
			this.vy = 0
			this.vz = 0
			this.ground = false
			this.hp = this.spec.hp
			this.go('wait')
			this.sim.say('comes', {who: this})
		})
	}

	// Whoever is near, rather not the one the boss has, nor one that another of them has.
	private prey() {
		return Array.reduce(this.sim.people, {best: Option.none<Fighter>(), far: 1e9}, (acc, p) => {
			if (p.s === 'down') return acc
			const far =
				hyp2(p.x - this.x, p.z - this.z) +
				(Option.contains(this.sim.boss.tgt, p) ? 4 : 0) +
				(Array.some(this.sim.foes, f => f !== this && f.attacks && hyp2(f.x - p.x, f.z - p.z) < 3) ? 5 : 0)
			return far < acc.far ? {best: Option.some(p), far} : acc
		}).best
	}

	private isBlocked(x: number, z: number) {
		if (Math.abs(x) > HALF - this.r || Math.abs(z) > HALF - this.r) return true
		// A step higher than this is a wall.
		if (this.sim.groundAt(x, z) - this.y > 0.6) return true
		return Array.some(
			this.sim.stubs,
			s => this.y < s.h - 0.2 && Math.abs(x - s.x) < s.w + this.r && Math.abs(z - s.z) < s.w + this.r
		)
	}

	private carry(dt: number) {
		const x: number = this.x + this.vx * dt
		const z: number = this.z + this.vz * dt
		if (this.isBlocked(x, this.z)) this.vx *= -0.3
		else this.x = x
		if (this.isBlocked(this.x, z)) this.vz *= -0.3
		else this.z = z
		const floor = this.sim.groundAt(this.x, this.z)
		if (this.ground && this.vy <= 0 && this.y - floor < 0.4) {
			this.y = damp(this.y, floor, 26, dt)
			this.vy = 0
			return
		}
		// Falls faster than a stone would, to feel heavy.
		this.vy -= 22 * dt
		this.y += this.vy * dt
		this.ground = this.y <= floor && this.vy <= 0
		if (!this.ground) return
		this.squash = -Number.min(9, 3 - this.vy * 0.6)
		this.y = floor
		this.vy = 0
	}

	private springBack(dt: number) {
		if (this.s === 'tell' || this.s === 'flat') {
			this.squashed = damp(this.squashed, this.s === 'tell' ? -0.36 : -0.4, 11, dt)
			this.squash = 0
			return
		}
		this.squash += (-this.squashed * 170 - this.squash * 9) * dt
		this.squashed = clamp(this.squashed + this.squash * dt, -0.45, 0.4)
	}
}

export function farTo(from: {readonly x: number; readonly z: number}, to: Option.Option<Fighter>) {
	return Option.match(to, {onNone: Function.constant(99), onSome: p => hyp2(p.x - from.x, p.z - from.z)})
}

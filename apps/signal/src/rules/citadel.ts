import {Array, Number, Option} from 'effect'

import {Carriage} from './carriage.ts'
import {exactCos, exactSin} from './exact.ts'
// No bone animation on the wire. The step number fixes both planted feet and the next landing. The four dates
// are the only permanent changes to the walk. All times, including the end of the walk, are simulation ticks.
import type {Fighter} from './fighter.ts'
import {gripsOf} from './grip.ts'
import type {Land} from './land.ts'
import {MOOR} from './march.ts'
import {clamp, larger, lerp, smaller, smooth} from './math.ts'
import type {Flat} from './math.ts'
import {Slots} from './slots.ts'
import type {Tape} from './tape.ts'
import {Nearest, Quat, Vec} from './vector.ts'
import {DT, HZ} from './wire.ts'

const STEP = 2 * HZ
const TURN = Math.PI / 24
const UP = new Vec(0, 1, 0)
const FRONT = new Vec(0, 0, 1)
const RIGHT = new Vec(1, 0, 0)
const CYCLE = 5 * HZ
const DROP = 3 * HZ

export class Joint {
	readonly at = new Vec()
	readonly turn = new Quat()
	readonly right = new Vec()
	readonly up = new Vec()
	readonly front = new Vec()
	scale = 1

	orient() {
		this.right.turned(this.turn, RIGHT)
		this.up.turned(this.turn, UP)
		this.front.turned(this.turn, FRONT)
	}
	point(out: Vec, x: number, y: number, z: number) {
		return out
			.set(this.at)
			.add(this.right, x)
			.add(this.up, y * this.scale)
			.add(this.front, z)
	}
	local(out: Vec, p: Vec) {
		out.difference(p, this.at).unturned(this.turn, out)
		out.put(out.x, out.y / this.scale, out.z)
		return out
	}
}

class Leg {
	readonly foot = new Joint()
	readonly mast = new Joint()
	readonly thigh = new Joint()
	readonly chain = new Joint()
	readonly post = new Vec()
	readonly side: number
	readonly end: number
	private readonly from = new Vec()
	private readonly to = new Vec()
	private readonly knee = new Vec()
	private readonly dir = new Vec()
	private readonly bend = new Vec()
	private last = -Infinity
	lift = 0
	sag = 0
	readonly index: number
	constructor(index: number) {
		this.index = index
		this.side = index < 2 ? -1 : 1
		this.end = index % 2 === 0 ? -1 : 1
	}

	private plant(out: Vec, step: number, land: Land) {
		const angle = step * TURN
		const radius = MOOR.radius + this.side * 17
		const ahead = Number.decrement(this.end * 16)
		const x = MOOR.x + radius * exactCos(angle) - ahead * exactSin(angle)
		const z = MOOR.z + radius * exactSin(angle) + ahead * exactCos(angle)
		out.put(x, land.ground(x, z), z)
	}

	// Each foot stays on one patch of earth while the other three advance.
	stride(t: number, land: Land, fall: number) {
		const phase = t / STEP
		const step = Math.floor((phase - this.index) / 4) * 4 + this.index
		if (step !== this.last) {
			this.plant(this.from, step - 1.5, land)
			this.plant(this.to, step + 2.5, land)
			this.last = step
		}
		const u = phase - step
		const go = smooth(u, 0.07, 0.87)
		this.lift = exactSin(Math.PI * clamp(u / 0.9)) * (1 - fall)
		this.foot.at.between(this.from, this.to, go)
		if (fall > 0) this.foot.at.y = lerp(this.foot.at.y, land.ground(this.foot.at.x, this.foot.at.z), fall)
		this.foot.at.y += this.lift * 5
		this.foot.turn.euler(-(step - 1.5 + 4 * go) * TURN, this.lift * 0.18, 0)
		this.foot.orient()
	}
	pose(deck: Joint, fall: number) {
		const hip = deck.point(this.thigh.at, this.side * 6, -2.5, Number.decrement(this.end * 14))
		const ankle = this.mast.at.sum(this.foot.at, UP, 4.2)
		const axis = this.dir.difference(ankle, hip)
		const length = larger(0.1, axis.length())
		axis.scale(1 / length)
		// Two links; as the shoring folds, the timber slides back into the foot.
		const reach = lerp(29, 12, fall)
		const along = clamp((12.5 ** 2 + length ** 2 - reach ** 2) / (2 * length), -12.4, 12.4)
		const bend = this.bend.scaled(deck.right, this.side).add(deck.front, this.end * 0.23)
		bend.add(axis, -axis.dot(bend)).unit()
		const knee = this.knee.sum(hip, axis, along).add(bend, Math.sqrt(12.5 ** 2 - along ** 2))
		this.thigh.turn.frame(axis.difference(knee, hip).unit(), deck.front)
		this.thigh.orient()
		this.mast.scale = axis.difference(knee, ankle).length() / 29
		this.mast.turn.frame(axis.unit(), deck.front)
		this.mast.orient()
		deck.point(this.post, this.side * 5.3, 2.4, this.end < 0 ? -9.8 : 8.9)
		this.chain.at.set(this.post)
		this.thigh.point(knee, 0, 14.5, 0)
		this.chain.scale = axis.difference(knee, this.post).length() / 12
		this.chain.turn.frame(axis.unit(), deck.front)
		this.chain.orient()
	}
}

export class Citadel {
	readonly deck = new Joint()
	readonly tower = new Joint()
	readonly ram = new Joint()
	readonly weights = [new Joint(), new Joint()] as const
	readonly legs = Array.makeBy(4, i => new Leg(i))
	readonly joints = [
		this.deck,
		this.deck,
		this.deck,
		this.tower,
		this.ram,
		...this.weights,
		...Array.flatMap(this.legs, leg => [leg.thigh, leg.mast, leg.foot]),
		...Array.map(this.legs, leg => leg.chain)
	]
	readonly cuts = new Float64Array(4)
	fell = 0
	active = false
	private readonly tilt = new Quat()
	private last = -1
	readonly carriage: Carriage
	private readonly land: Land
	constructor(land: Land) {
		this.land = land
		this.carriage = new Carriage(this, land)
	}

	static near(at: Flat, r: number) {
		return Math.abs(at.x - MOOR.x) < r + 60 && Math.abs(at.z - MOOR.z) < r + 60
	}

	pose(tick: number) {
		const now = this.fell > 0 ? smaller(this.fell + DROP, tick) : tick
		if (this.last === now) return
		this.last = now
		const t = this.fell > 0 ? smaller(now, this.fell) : now
		const angle = (t / STEP) * TURN
		const fall = this.fell > 0 ? clamp((now - this.fell) / DROP) : 0
		const sink = fall * fall * (3 - 2 * fall)
		const deck = this.deck
		const rock = this.stride(t, now, sink)
		const x = MOOR.x + MOOR.radius * exactCos(angle)
		const z = MOOR.z + MOOR.radius * exactSin(angle)
		const floor = this.fell > 0 ? this.land.ground(x, z) + 7 : 0
		deck.at.put(x, lerp(34 + rock.mean, floor, sink), z)
		deck.turn.euler(-angle, lerp(rock.pitch, 0.08, sink), lerp(rock.roll, -0.11, sink))
		deck.orient()
		this.carry(t, sink)
		this.carriage.step(now)
		for (const grip of this.grips) grip.step()
	}
	private stride(t: number, now: number, sink: number) {
		const rock = {mean: 0, pitch: 0, roll: 0}
		for (const leg of this.legs) {
			leg.stride(t, this.land, sink)
			const cut = this.cuts[leg.index] ?? 0
			leg.sag = cut === 0 ? 0 : 5.2 * smooth(now - cut, 0, HZ)
			const height = leg.foot.at.y - 6 * leg.lift - leg.sag
			rock.mean += height * 0.25
			rock.pitch -= (height * leg.end) / 120
			rock.roll += (height * leg.side) / 88
		}
		return rock
	}
	private carry(t: number, sink: number) {
		const deck = this.deck
		deck.point(this.tower.at, -0.4, 0, -16.5)
		this.tower.turn.product(deck.turn, this.tilt.euler(0, -0.035, 0.02))
		this.tower.orient()
		for (const i of [0, 1] as const) {
			const weight = this.weights[i]
			deck.point(weight.at, i === 0 ? -1.5 : 2, -7, i === 0 ? -13 : 13)
			weight.turn.product(deck.turn, this.tilt.euler(0, 0.29 * exactSin(t / 87 + i), 0))
			weight.orient()
		}
		deck.point(this.ram.at, 0, 8.6, 3.4)
		this.swingAt(t)
		for (const leg of this.legs) leg.pose(deck, sink)
	}
	// The ram is drawn toward the gate, then comes down the middle aisle. A parry mirrors its clock
	// at the instant of contact; anyone further along is safe, even on a replay.
	readonly grips = gripsOf(this)
	readonly struck = new Slots()
	turned = -1
	revision = 0
	private readonly head = new Vec()
	private readonly tail = new Vec()
	private readonly foot = new Vec()
	private readonly edge = new Nearest()
	private readonly direction = new Vec()
	private readonly check = new Vec()
	get warns() {
		return this.fell === 0 && this.phase >= 110 && this.phase < 185 && this.turned < this.last - this.phase
	}
	private swing = 0
	private phase = 0

	private swingAt(tick: number) {
		this.phase = tick % CYCLE
		const turn = this.turned - (tick - this.phase)
		const phase = turn >= 0 ? 2 * turn - this.phase : this.phase
		const pulled = smooth(phase, 0, 145)
		const swept = smooth(phase, 150, 302)
		const rest = smooth(phase, 304, CYCLE)
		this.swing = (pulled - 2 * swept + rest) * 0.98
		this.ram.turn.product(this.deck.turn, this.tilt.euler(0, this.swing, 0))
		this.ram.orient()
		this.ram.point(this.head, 0, -7.2, 3.8)
		this.ram.point(this.tail, 0, -7.2, -3.3)
	}
	threatens(who: Fighter) {
		if (
			!this.active ||
			this.fell > 0 ||
			this.phase < 110 ||
			this.phase > 295 ||
			this.turned >= this.last - this.phase
		) {
			return false
		}
		const at = this.deck.local(this.check, who.place)
		return Math.abs(at.x) < 2 && Math.abs(at.z - 3.4) < 7 && Math.abs(at.y + who.alt) < 3
	}
	// As the two abutments come down, the rubble rolls out ahead of them. Move anyone below
	// towards the nearer edge before the ceiling reaches them; the arch itself stays open.
	private clearBelow(who: Fighter) {
		if (who.rider.part >= 0 || !this.carriage.nearby(who.place.x, who.place.z)) return
		const at = this.deck.local(this.check, who.place)
		const high = at.y + who.alt
		const side = Math.abs(at.x)
		const end = Math.abs(Number.increment(at.z))
		if (
			!Number.between(high, {maximum: -2, minimum: -21}) ||
			side > 8.6 ||
			!Number.between(end, {maximum: 23.5, minimum: 2.6})
		) {
			return
		}
		this.evacuate(who, side, end)
	}
	private evacuate(who: Fighter, side: number, end: number) {
		const at: Vec = this.check
		const push: Vec = this.direction
		if (8.6 - side < smaller(end - 2.6, 23.5 - end)) {
			push.scaled(this.deck.right, at.x < 0 ? -1 : 1)
		} else {
			const sign = at.z < -1 ? -1 : 1
			push.scaled(this.deck.front, end < 13 ? -sign : sign)
		}
		push.y = 0
		who.drag(push.scale(16 * DT))
		who.rig.solid()
	}

	fight(friends: readonly Fighter[]) {
		if (this.fell === 0) {
			if (this.phase === 0) this.struck.clear()
			for (const who of friends) this.answer(who)
		} else if (this.last < this.fell + DROP) {
			for (const who of friends) this.clearBelow(who)
		}
		for (const who of friends) this.carriage.board(who)
	}

	private answer(who: Fighter) {
		if (who.dead || this.fell > 0 || !this.carriage.nearby(who.place.x, who.place.z)) return
		const act: Fighter['act'] = who.act
		if (act.def.power > 0 && !act.loads && act.t >= act.def.bite[0] && act.t <= act.def.bite[1]) this.cut(who)
		if (this.threatens(who)) this.strike(who)
	}
	private strike(who: Fighter) {
		const act: Fighter['act'] = who.act
		if (this.phase === 110) who.tell('white', this.head, 1)
		if (this.phase < 150 || this.struck.has(who.slot) || who.immune > 0 || who.dashes) return
		const chest: Vec = who.rig.chest.at
		if (this.edge.between(this.tail, this.head, who.rig.pelvis.at, chest) > 1.16) return
		this.struck.add(who.slot)
		if (act.name === 'parry' && act.t > act.def.ward[0] && act.t + act.held < who.feel.parry.throws) {
			this.turned = this.last
			this.revision += 1
			who.start('ward')
			who.tell('parry', chest, 1.8)
			return
		}
		const dir = this.direction.set(this.deck.front)
		who.tell('hit', chest, 1.6)
		who.spend(who.full * 0.36)
		who.suffer({as: Option.some('fall'), dir, height: 0.96, power: 2.4, side: 1, up: 0.5, wear: 0})
	}
	private cut(who: Fighter) {
		for (const leg of this.legs) {
			this.foot.sum(leg.post, this.deck.up, -2.25)
			if (this.cuts[leg.index] === 0 && this.edge.between(who.blade.held, who.blade.tip, leg.post, this.foot) < 0.94) {
				this.sever(leg, who)
				return
			}
		}
	}
	private sever(leg: Leg, who: Fighter) {
		this.cuts[leg.index] = this.last
		this.revision += 1
		who.tell('wall', leg.post, 2)
		if (Array.countBy(this.legs, part => this.cuts[part.index] !== 0) === 3) {
			this.fell = this.last
			who.tell('slam', this.deck.at, 2)
		}
	}
	keep(tape: Tape) {
		tape.nums(this.cuts)
		tape.keep(this, 'fell', 'revision', 'struck', 'turned')
		if (tape.loads) this.last = -1
	}
}

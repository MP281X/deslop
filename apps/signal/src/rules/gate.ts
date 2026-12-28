// What a swung door meets: the whole slab, everywhere it was between two steps, never the reach of a sword.
import {Array, Option, String, Tuple, pipe} from 'effect'

import type {Act} from './act.ts'
import {FORE, LEAF} from './barrier.ts'
import type {Blow} from './blow.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2, exactCos, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, lerp, smaller} from './math.ts'
import type {Slab} from './slab.ts'
import type {Solid} from './solid.ts'
import {Way} from './solid.ts'
import {UP, Vec} from './vector.ts'

const HALVINGS = [0, 1, 2, 3, 4, 5, 6] as const
// How far round from where he faces somebody he fell on is thrown, the best way first.
const THROWS = [1.32, -1.32, 1.57, -1.57, 0.96, -0.96, 0.55, -0.55, 0] as const
// Metres a second at which he leaves from under it.
const HURLS = 12.5

function core(from: number, to: number, wide: number) {
	const by = to - from
	if (Math.abs(by) < 1e-8) return Math.abs(from) > wide ? Tuple.make(1, 0) : Tuple.make(0, 1)
	const near = (-wide - from) / by
	const far = (wide - from) / by
	return Tuple.make(smaller(near, far), larger(near, far))
}

export class Gate {
	private readonly blow: Blow
	private readonly chronicle: Chronicle
	private readonly me: Fighter
	private readonly door: Slab

	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly from = new Vec()
	// Where on the slab it met him.
	private readonly spot = new Vec()
	private readonly shift = new Vec()
	private readonly to = new Vec()
	private readonly out = new Way()
	private part = 0

	constructor(me: Fighter, door: Slab, chronicle: Chronicle, blow: Blow) {
		this.me = me
		this.door = door
		this.chronicle = chronicle
		this.blow = blow
	}

	step(others: readonly Fighter[]) {
		if (this.door.rebounds) this.rebound()
		const act: Act = this.me.act
		if (Array.isReadonlyArrayNonEmpty(this.me.contact.close)) this.door.unpin()
		if (String.isNonEmpty(act.def.gate) && act.t >= act.def.bite[0] && act.t <= act.def.bite[1]) this.swing(act, others)
		else this.rests(act, others)
		if (this.me.dead) return
		const pressing =
			this.me.act.def.gate === 'down' &&
			this.me.act.t >= this.me.act.def.bite[0] &&
			this.me.act.t < this.me.act.def.bite[1] + 0.55
		const moved = Array.reduce(
			others,
			false,
			(some, other) =>
				(other.firm &&
					this.door.held.distance(other.place) <= 4 &&
					this.door.makeRoom(Array.take(other.rig.bones, 7), {pressing})) ||
				some
		)
		this.door.regrip({moved})
		if (this.me.act.def.gate === 'down') this.lands(this.me.act)
	}

	// It met a wall and is thrown back.
	private rebound() {
		this.chronicle.say('wall', this.me, {along: UP, at: this.door.held}).thing = 'door'
		this.me.start('rebound', {from: this.me.act.name})
		this.me.slow = 0.065
	}

	private rests(act: Act, others: readonly Fighter[]) {
		this.me.spares(others)
		const falls = act.def.gate === 'down' && !act.boom
		if (this.me.fast > 0 && !falls) this.chronicle.say('cutend', this.me, {at: this.door.tip})
		this.me.fast = 0
	}

	private swing(act: Act, others: readonly Fighter[]) {
		if (this.me.fast === 0) this.chronicle.say('cut', this.me, {at: this.door.tip, power: act.def.power / 3.2})
		this.me.fast = 1
		const parts = clamp(Math.ceil(this.door.gone / 0.06), 1, 24)
		for (const other of others) {
			if (this.me.act !== act) return
			if (!other.dead && other.firm && !act.hasMet(other.slot) && this.door.held.distance(other.place) <= 5) {
				this.meet(act, other, parts)
			}
		}
	}

	private meet(act: Act, other: Fighter, parts: number) {
		const away = other.awayFrom(act.def)
		if (this.isAnswered(act, other)) act.misses(other.slot)
		other.rig.hurt()
		if (other.slipped) this.dodges(other, parts)
		if (away && !other.act.def.dash) return
		pipe(
			Array.range(1, parts),
			Array.findFirst(nth => this.finds(other, nth / parts)),
			Option.map(nth => {
				act.passes(other.slot)
				if (away) this.pass(act, other)
				else this.hit(act, other, nth / parts)
			})
		)
	}

	// Where he stood before his dash it would have met him.
	private dodges(other: Fighter, parts: number) {
		this.shift.put(
			other.stood.x - other.place.x,
			other.stood.y - other.place.y - other.alt,
			other.stood.z - other.place.z
		)
		if (Array.some(Array.range(1, parts), nth => this.finds(other, nth / parts))) this.me.missed(other)
		this.shift.put(0, 0, 0)
	}

	private pass(act: Act, other: Fighter) {
		if (other.act.t >= 0.2) return
		act.misses(other.slot)
		this.me.missed(other)
	}

	private hit(act: Act, other: Fighter, share: number) {
		act.catches(other.slot)
		this.spot.z += FORE
		this.blow.land(this.me, other, {...this.door.met(this.spot, share), part: this.part, share})
		if (act.def.gate === 'down' && other.act.def.lying) this.hurl(other)
	}

	// He got out of its way at the right moment, wherever he went.
	private isAnswered(act: Act, other: Fighter) {
		if (!other.dashes || act.t < act.contact - 0.025 || act.t >= act.contact + 0.09) return false
		const x = other.place.x - this.me.place.x
		const z = other.place.z - this.me.place.z
		return x * x + z * z < 22 && x * exactSin(this.me.yaw) + z * exactCos(this.me.yaw) > -0.55
	}

	private finds(other: Fighter, share: number) {
		const high = other.alt > 0 && other.act.on && other.act.t > 0.05
		return Array.some(other.rig.hurts, (part, nth) => {
			// In the air the legs are drawn up.
			if (high && nth === clamp(nth, 4, 7)) return false
			const before = other.partsBefore[nth] ?? part
			this.door.seen(this.from, this.a.between(before.a, part.a, share).add(this.shift), share)
			this.door.seen(this.to, this.b.between(before.b, part.b, share).add(this.shift), share)
			this.from.z -= FORE
			this.to.z -= FORE
			if (!this.touches(part.radius)) return false
			this.part = nth
			return true
		})
	}

	// How far a limb's axis is from the slab: only the piece of it near by counts, and along that it has one nearest point.
	private touches(radius: number) {
		const x = core(this.from.x, this.to.x, LEAF.x + radius)
		const y = core(this.from.y, this.to.y, LEAF.y + radius)
		const z = core(this.from.z, this.to.z, LEAF.z + radius)
		const span = {from: larger(larger(0, x[0]), larger(y[0], z[0])), to: smaller(smaller(1, x[1]), smaller(y[1], z[1]))}
		if (span.from > span.to) return false
		for (const _ of HALVINGS) {
			const share = (span.from + span.to) * 0.5
			this.a.between(this.from, this.to, share)
			this.spot.put(
				clamp(this.a.x, -LEAF.x, LEAF.x),
				clamp(this.a.y, -LEAF.y, LEAF.y),
				clamp(this.a.z, -LEAF.z, LEAF.z)
			)
			this.a.add(this.spot, -1)
			if (this.a.dot(this.a) <= radius * radius) return true
			if (this.a.dot(this.b.difference(this.to, this.from)) > 0) span.to = share
			else span.from = share
		}
		return false
	}

	// It lies flat: the ground breaks under it.
	private lands(act: Act) {
		if (act.boom || act.t < act.def.bite[1]) return
		this.me.fast = 1
		// Somebody may hold its rim up a little longer.
		if (this.door.held.y > this.me.place.y + 0.55 && act.t < act.def.bite[1] + 0.12) return
		act.quakes()
		const at = this.a.set(this.door.held)
		at.y = this.me.ground.beneath(at.x, at.z) + 0.01
		const yaw = exactAtan2(this.door.lies.x, this.door.lies.z)
		this.chronicle.say('crack', this.me, {along: this.b.put(exactSin(yaw), 0, exactCos(yaw)), at}).yaw = yaw
		this.me.bearing.liftSpeed -= 0.9
	}

	// Whoever it fell on is thrown clear of it, where there is room: by the near edge, else on past the front one.
	private hurl(other: Fighter) {
		const s = exactSin(this.me.yaw)
		const c = exactCos(this.me.yaw)
		const x = other.place.x - this.me.place.x
		const z = other.place.z - this.me.place.z
		const side = x * c - z * s
		const fore = x * s + z * c
		const near = side < 0 ? -1 : 1
		const best = Array.reduce(THROWS, {score: -Infinity, x: s, z: c}, (most, angle) => {
			const to = {x: exactSin(this.me.yaw + angle * near), z: exactCos(this.me.yaw + angle * near)}
			const far = this.runs(other, to)
			const run = smaller(far, 1.95)
			const outside = larger(
				Math.abs(side + run * (to.x * c - to.z * s)) - 1.02,
				fore + run * (to.x * s + to.z * c) - 4.5
			)
			const score = far + smaller(0.75, outside) * 3 + 0.14 * exactCos(angle)
			return score > most.score ? {...to, score} : most
		})
		other.flies(HURLS * best.x, HURLS * best.z)
	}

	// How far he slides that way over even ground before something stops him.
	private runs(other: Fighter, to: {readonly x: number; readonly z: number}) {
		const solids = other.contact.close
		const from = {far: 0, open: true, y: other.place.y}
		return Array.reduce(Array.range(1, 17), from, (way, nth) => {
			if (!way.open) return way
			const far = nth * 0.2
			const x = other.place.x + to.x * far
			const z = other.place.z + to.z * far
			const y = other.ground.height(x, z, way.y)
			const open = Math.abs(y - way.y) <= 0.4 && !Array.some(solids, solid => this.isNear(solid, {far, x, y, z}))
			return open ? {far, open, y} : {...way, open}
		}).far
	}

	private isNear(solid: Solid, at: {readonly far: number; readonly x: number; readonly y: number; readonly z: number}) {
		return (
			solid.y1 > at.y + 0.18 &&
			solid.y0 < at.y + 1.6 &&
			solid.away(at.x, at.z, this.out).d < smaller(0.98, lerp(0.36, 1.14, at.far))
		)
	}
}

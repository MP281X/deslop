// Two that stand near each other: they keep an arm's length, and never share a place.
import {Array} from 'effect'

import {MARGIN} from './bounds.ts'
import type {Bounds} from './bounds.ts'
import {exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {larger, smaller} from './math.ts'
import type {Part} from './skeleton.ts'
import {Tread} from './tread.ts'
import {Nearest, Vec} from './vector.ts'
import {FRIENDS} from './wire.ts'

// Metres between friends.
const FRIENDLY = 1
// Metres within which their bodies may touch.
const NEAR = 3.3
// Metres each is moved out of the other at most in one step: a dash into somebody comes out of him over a few.
const EASED = 0.12

// A standing friend does not go along for the ride. If both have
// stopped in the same place, let them find their footing together.
function yieldTo(body: Fighter, other: Fighter, x: number, z: number) {
	if (body.alt > 0) return
	if (body.want.x * x + body.want.z * z < 0) return
	if (body.rests && !other.rests) return
	body.apart.put(body.apart.x + x, 0, body.apart.z + z)
}

// Check the combined shove, not the directions of individual friends.
export function footing(body: Fighter) {
	const far = exactHypot(body.apart.x, body.apart.z)
	if (far === 0) return
	const x = body.place.x + (body.apart.x * 0.36) / far
	const z = body.place.z + (body.apart.z * 0.36) / far
	const h = body.ground.height(x, z, body.place.y)
	if (Math.abs(h - body.place.y) > 0.28 || h <= body.land.water(x, z) + 0.08 || !body.contact.roomy(x, z, 0)) {
		body.apart.put(0, 0, 0)
	} else if (far > 2.2) {
		body.apart.scale(2.2 / far)
	}
}

// Near enough to touch. Friends walk through one of them who is down, to help.
export function meets(p: Fighter, q: Fighter) {
	const x = p.place.x - q.place.x
	const z = p.place.z - q.place.z
	if (x * x + z * z >= NEAR * NEAR) return false
	return !((p.dead && p.slot < FRIENDS) || (q.dead && q.slot < FRIENDS))
}

// Used again for other two in the next step.
export class Pair {
	private p: Fighter
	private q: Fighter
	// How often each had been moved when neither was found in the other.
	private calmP = -1
	private calmQ = -1

	private readonly a = new Vec()
	private readonly b = new Vec()
	private deep = 0
	// Metres they were moved apart in this step.
	private moved = 0
	private readonly nearest = new Nearest()
	private readonly tread = new Tread()
	private x = 0
	private z = 0

	// The lower slot first: a friend before an enemy.
	constructor(p: Fighter, q: Fighter) {
		this.p = p
		this.q = q
	}

	// Only friends pass through each other.
	get rivals() {
		return this.q.kind.foe
	}

	private get apart() {
		return this.p.place.y + this.p.alt - this.q.place.y - this.q.alt
	}

	join(p: Fighter, q: Fighter) {
		this.p = p
		this.q = q
		this.calmP = -1
		this.calmQ = -1
	}

	// Whoever comes nearer stops there of its own, and what is too near gives way.
	give() {
		this.moved = 0
		const x = this.q.place.x - this.p.place.x
		const z = this.q.place.z - this.p.place.z
		const far = exactHypot(x, z)
		const safe = far === 0 ? 1 : far
		if (Math.abs(this.apart) >= 1.4 || this.covers) return
		if (this.rivals) {
			this.keepRoom(x, z, safe)
		} else if (far < FRIENDLY) {
			const by = smaller(2.2, (FRIENDLY - far) * 5)
			const x1 = (far === 0 ? 1 : x / safe) * by
			const z1 = (z / safe) * by
			yieldTo(this.p, this.q, -x1, -z1)
			yieldTo(this.q, this.p, x1, z1)
		}
	}

	// A sheet comes down on him: neither gives way.
	private get covers() {
		return this.p.act.soars || this.q.act.soars
	}

	private get tumbles() {
		return Array.some([this.p, this.q], one => one.act.def.dash || one.dead || one.act.def.lying)
	}

	private keepRoom(x: number, z: number, far: number) {
		const kept = this.tumbles ? 'tumbles' : 'stands'
		const least = larger(this.p.rig.build.room[kept], this.q.rig.build.room[kept])
		if (far >= least || !this.q.firm) return
		const by = ((least - far) * (this.tumbles ? 14 : 20)) / far
		const stop = this.tumbles ? 0 : smaller(1, (least - far) / 0.15) / far
		const p = stop * larger(0, (this.p.velocity.x * x + this.p.velocity.z * z) / far)
		const q = stop * larger(0, -(this.q.velocity.x * x + this.q.velocity.z * z) / far)
		this.p.apart.put(this.p.apart.x - x * (by * 0.6 + p), 0, this.p.apart.z - z * (by * 0.6 + p))
		this.q.apart.put(this.q.apart.x + x * (by * 0.4 + q), 0, this.q.apart.z + z * (by * 0.4 + q))
	}

	// Whoever is in the other is moved out sideways, in the same step.
	solve(nth: number) {
		if (this.calmP === this.p.contact.moves && this.calmQ === this.q.contact.moves) return false
		if (this.parts(nth)) {
			this.p.contact.stir()
			this.q.contact.stir()
			return true
		}
		this.calmP = this.p.contact.moves
		this.calmQ = this.q.contact.moves
		return false
	}

	private parts(nth: number) {
		if (!this.isClose) return false
		if (this.treads(nth)) return true
		this.deepest()
		if (this.deep <= 0.001) return false
		const by = exactHypot(this.x, this.z)
		const eased = smaller(by, EASED - this.moved)
		if (eased <= 0) return false
		this.moved += eased
		this.x *= eased / by
		this.z *= eased / by
		const share = this.share(nth)
		this.p.shove(this.x * share, this.z * share, 1)
		this.q.shove(-this.x * (1 - share), -this.z * (1 - share), 1)
		return true
	}

	private get isClose() {
		if (!this.rivals || this.covers || !this.p.firm || !this.q.firm) return false
		return exactHypot(this.p.place.x - this.q.place.x, this.p.place.z - this.q.place.z) <= 3
	}

	private deepest() {
		this.deep = 0.001
		const box: Bounds = this.q.contact.outline
		if (box.apart(this.p.contact.outline, 2 * MARGIN)) return
		for (const part of this.p.rig.solids) {
			if (box.holds(part)) this.presses(part)
		}
	}

	private presses(part: Part) {
		for (const other of this.q.rig.solids) this.press(part, other)
	}

	private treads(nth: number) {
		if (this.q.rig.build.treads) return this.tread.clear(this.p, this.q, nth)
		return this.p.rig.build.treads && this.tread.clear(this.q, this.p, nth)
	}

	// How much of the way out the first of them goes: whoever stands against a wall cannot.
	private share(nth: number) {
		if (this.p.pinned !== this.q.pinned) return this.q.pinned ? 1 : 0
		if (this.p.pinned) return 0.5
		if (this.q.dead) return 1
		if (this.p.dead) return 0
		return nth > 3 ? 0.5 : 0.6
	}

	private press(part: Part, other: Part) {
		const reach = part.radius + other.radius
		if (Math.abs(part.a.x - other.a.x) + Math.abs(part.a.z - other.a.z) > 1.7) return
		const deep = reach - this.nearest.between(part.a, part.b, other.a, other.b)
		if (deep <= this.deep) return
		this.deep = deep
		this.a.between(part.a, part.b, this.nearest.along)
		this.b.between(other.a, other.b, this.nearest.other)
		const x = this.a.x - this.b.x
		const y = this.a.y - this.b.y
		const z = this.a.z - this.b.z
		const far = exactHypot(x, z)
		const ox = this.p.place.x - this.q.place.x
		const oz = this.p.place.z - this.q.place.z
		const length = exactHypot(ox, oz)
		const safe = length === 0 ? 1 : length
		const high = Math.sqrt(larger(0, reach * reach - y * y))
		if (far < 0.03 || x * ox + z * oz < -0.2 * far * safe) {
			this.lead(ox / safe, oz / safe, larger(smaller(0.3, high), deep))
		} else {
			this.lead(x / far, z / far, larger(smaller(0.3, high - far), deep))
		}
	}

	private lead(x: number, z: number, by: number) {
		this.x = x * by
		this.z = z * by
	}
}

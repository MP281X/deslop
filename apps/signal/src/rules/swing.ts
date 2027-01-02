// The whole edge, everywhere it was between two steps, against all that is solid on its way.
import {Array, Option, Number, Predicate} from 'effect'

import type {Act} from './act.ts'
import type {Blow} from './blow.ts'
import {SENTINEL} from './builds.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {atFront, isFront} from './keeper-strikes.ts'
import {clamp, larger, lerp, smaller} from './math.ts'
import type {Part} from './skeleton.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {structureOf} from './structures.ts'
import type {Material} from './structures.ts'
import {Nearest, UP, Vec} from './vector.ts'

// Metres a second from which an edge cuts, and half its thickness.
const FAST = 7
const EDGE = 0.055
// A sheet that has dropped flat: metres it lies behind and before its hips, and half its width there.
export const FLAT = {before: 1.3, behind: -1.95, narrow: 1.4, wide: 2} as const
const NOWHERE = new Vec()

export class Swing {
	private readonly blow: Blow
	private readonly chronicle: Chronicle
	private readonly me: Fighter

	// The edge at a moment between the two steps.
	private readonly root = new Vec()
	private readonly tip = new Vec()
	// How far its tip came in the step, and which way.
	private gone = 0
	private readonly way = new Vec()
	private readonly along = new Vec()

	// What it met first at that moment: how far along the edge, and what.
	private end = 2
	private wall = Option.none<Solid>()
	private material: typeof Material.Type = 'stone'
	private readonly wallNormal = new Vec()
	private best = 0
	private bestAt = 0
	private part = 0
	private victim: Fighter
	// During a dodge probe the blade sees just this one dash as vulnerable, this far from where it is.
	private probe = -1
	private readonly shift = new Vec()

	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly cut = new Cut()
	private readonly near = new Nearest()
	private readonly normal = new Vec()
	private readonly out = new Way()

	constructor(me: Fighter, chronicle: Chronicle, blow: Blow) {
		this.me = me
		this.victim = me
		this.chronicle = chronicle
		this.blow = blow
	}

	private get power() {
		return this.me.act.def.power / 3.2
	}

	step(others: readonly Fighter[]) {
		const act: Act = this.me.act
		if (isFront(act.def)) {
			this.me.fast = 0
			this.front(act, others)
			if (act.t > act.def.bite[1]) this.me.spares(others)
			return
		}
		this.sweep(act, others)
	}

	private force(act: Act, speed: number) {
		if (this.me.carved) return 1
		const least = act.def.iron && this.me.fast > 0 ? 3 : FAST
		return clamp((speed - least) / 8)
	}

	private sweep(act: Act, others: readonly Fighter[]) {
		this.way.difference(this.me.blade.tip, this.me.tipBefore)
		this.gone = this.way.length()
		const speed = this.gone / larger(this.me.last, 1e-5)
		const was = this.me.fast
		this.me.fast = this.cuts(act) ? this.force(act, speed) : 0
		this.along.set(this.way)
		if (this.gone > 1e-6) this.along.unit()
		if (this.me.fast > 0) this.dodges(act, others)
		this.announce()
		if (this.me.fast > 0) {
			this.through(act, others)
			this.scoreFloor()
			this.clears(act, others)
		}
		if (was > 0 && this.me.fast <= 0) this.me.spares(others)
		this.quake(act, speed)
		if (act.def.soars.over < Infinity) this.flop(act, others)
	}

	private scoreFloor() {
		// A miss can still bite the paving. Never run this on a dodge probe.
		if (this.me.fast > 0 && this.me.blade.tip.y < this.me.place.y + 0.4) {
			Option.getOrUndefined(this.me.land.breakage)?.trace(
				this.me.act.def.quake ? 'impact' : 'gouge',
				this.me.blade.tip,
				this.bearing,
				this.me.land
			)
		}
	}

	// This edge runs along the floor, not along either arm. A patch of ground
	// stays dangerous for twelve ticks, but a body crossing twice is struck once.
	private front(act: Act, others: readonly Fighter[]) {
		if (!Number.between(act.t, {maximum: act.def.bite[1], minimum: act.def.touch})) return
		if (!act.boom) {
			act.quakes()
			Option.getOrUndefined(this.me.land.breakage)?.trace('impact', this.me.place, this.me.yaw, this.me.land)
			this.chronicle.say('slam', this.me, {along: UP, at: this.me.place, power: this.power})
		}
		Array.forEach(others, foe => {
			if (foe.dead || !foe.firm || foe.immune > 0 || act.met.has(foe.slot)) return
			if (foe.slipped && this.crosses(act, foe, foe.stood)) this.me.missed(foe)
			else if (this.crosses(act, foe, foe.place)) this.runsInto(act, foe)
		})
	}

	private crosses(act: Act, foe: Fighter, at: Vec) {
		return (
			atFront(act.def, act.t, {x: at.x - this.me.place.x, z: at.z - this.me.place.z}, this.me.yaw) &&
			this.me.contact.clear(this.me.rig.belly.at, foe.rig.belly.at)
		)
	}

	private runsInto(act: Act, foe: Fighter) {
		if (foe.awayFrom(act.def) || foe.alt > 0.35) {
			this.me.missed(foe)
			return
		}
		const edge = new Vec(foe.place.x - this.me.place.x, 0, foe.place.z - this.me.place.z).unit()
		if (act.name === 'close') edge.scale(-1)
		this.blow.land(this.me, foe, {edge, part: 6, where: new Vec(foe.place.x, foe.place.y + 0.18, foe.place.z)})
	}

	// Nothing of a sword cuts in a sheet that falls.
	private cuts(act: Act) {
		if (act.def.soars.over < Infinity || act.def.power <= 0 || act.loads) return false
		if (this.me.carved && act.t > act.def.bite[1]) return false
		return (!act.early || act.def.falls > 0) && this.me.alt >= 0
	}

	// The tip can cross the speed threshold several times in one stroke.
	// A charged swing is already announced on release.
	private announce() {
		const act: Act = this.me.act
		const heavy = act.def.heavy
		if (act.told || !(heavy ? act.let : this.me.fast > 0)) return
		act.told = true
		if (heavy) this.chronicle.say('heavy', this.me, {at: this.me.blade.tip, power: 2 + act.level})
		else this.chronicle.say('cut', this.me, {along: this.along, at: this.me.tipBefore, power: this.power})
	}

	// A great blow shakes the ground where it comes down.
	private quake(act: Act, speed: number) {
		if (!act.def.quake || act.boom || (act.def.falls > 0 && !act.let)) return
		const lies = this.me.blade.tip.y - this.me.place.y < 0.12
		if (act.t <= act.def.bite[1] && !(speed > 4 && act.t > act.def.lock[0] && lies)) return
		act.quakes()
		const tip = this.me.blade.tip
		// Test the underside of the striking edge, not its centre or a
		// projection onto a floor that might be well below the swing.
		this.a.put(tip.x, tip.y - this.width, tip.z)
		Option.getOrUndefined(this.me.land.breakage)?.trace('impact', this.a, this.bearing, this.me.land)
		this.a.y = this.me.ground.beneath(tip.x, tip.z) + 0.02
		this.chronicle.say('slam', this.me, {along: UP, at: this.a, power: this.power})
		this.me.bearing.liftSpeed -= 0.5
	}

	// Spread out it drops flat: whoever is under it as it lands is struck, where it is drawn and nowhere else.
	private flop(act: Act, others: readonly Fighter[]) {
		if (act.boom || act.t < act.def.soars.lands) return
		act.quakes()
		const fall = this.me.tear.fall
		this.a.put(fall.x, this.me.ground.beneath(fall.x, fall.z) + 0.05, fall.z)
		Option.getOrUndefined(this.me.land.breakage)?.trace('impact', this.a, this.me.yaw, this.me.land)
		this.chronicle.say('flop', this.me, {along: UP, at: this.a, power: this.power})
		for (const foe of others) this.fallsOn(act, foe)
		this.me.spares(others)
	}

	private fallsOn(act: Act, foe: Fighter) {
		this.b.put(foe.place.x, foe.place.y + foe.alt, foe.place.z)
		if (this.isUnder(foe, this.b)) {
			if (!this.isInTheOpen(foe.place)) return
			if (foe.awayFrom(act.def)) {
				this.me.missed(foe)
				return
			}
			const where = new Vec(foe.place.x, foe.place.y + 1.4, foe.place.z)
			const edge = this.me.local(new Vec(), 0, 0.3, this.me.tear.lies)
			edge.y = -0.95
			this.blow.land(this.me, foe, {edge, part: 2, where})
		} else if (foe.slipped && this.isUnder(foe, foe.stood) && this.isInTheOpen(foe.stood)) {
			this.me.missed(foe)
		}
	}

	private isUnder(foe: Fighter, at: Vec) {
		const fall: Vec = this.me.tear.fall
		const from = this.me.seen(this.a, at.x - fall.x, at.z - fall.z, this.me.tear.lies)
		const along = (from.z - FLAT.behind) / (FLAT.before - FLAT.behind)
		return (
			!foe.dead &&
			foe.firm &&
			foe.immune === 0 &&
			Math.abs(at.y - this.me.place.y) <= 1.7 &&
			along >= 0 &&
			along <= 1 &&
			Math.abs(from.x) <= lerp(FLAT.wide, FLAT.narrow, along)
		)
	}

	private isInTheOpen(at: Vec) {
		this.a.put(this.me.place.x, this.me.place.y + 0.6, this.me.place.z)
		this.b.put(at.x, at.y + 0.6, at.z)
		return !this.isWalled(this.a, this.b)
	}

	private isWalled(from: Vec, to: Vec) {
		return Array.some(this.me.contact.close, solid => this.cut.through(solid, from, to))
	}

	// A dash or a jump saved somebody if the real sweep would have landed on him first, in it or where he stood before it,
	// with the other bodies and walls still in the way.
	private dodges(act: Act, others: readonly Fighter[]) {
		for (const foe of others) {
			if ((foe.dashes || foe.springs) && foe.awayFrom(act.def)) this.dodge(act, others, foe, NOWHERE)
			if (foe.slipped) this.dodge(act, others, foe, foe.dashed(new Vec()))
		}
	}

	// A red blow that goes by under a jump, where he would stand, is over for him: it does not meet him as he lands.
	private clears(act: Act, others: readonly Fighter[]) {
		if (act.def.warn !== 'red') return
		for (const foe of Array.filter(others, one => one.aloft)) {
			this.dodge(act, others, foe, new Vec(0, -foe.alt, 0))
		}
	}

	private dodge(act: Act, others: readonly Fighter[], foe: Fighter, shift: Vec) {
		this.shift.set(shift)
		this.probe = foe.slot
		if (!this.me.evaded.has(foe.slot) && !act.met.has(foe.slot) && this.reaches(foe)) this.through(act, others)
		this.probe = -1
	}

	private through(act: Act, others: readonly Fighter[]) {
		const foes = Array.filter(
			others,
			other =>
				(this.probe === other.slot || !other.awayFrom(act.def)) && !act.met.has(other.slot) && this.reaches(other)
		)
		for (const foe of foes) foe.rig.hurt()
		const root = this.me.blade.root.distance(this.me.rootBefore)
		const parts = clamp(Math.ceil(larger(this.gone, root) / 0.04), 1, 16)
		for (const nth of Array.range(1, parts)) if (this.cutAt(act, foes, nth, parts)) return
	}

	private reaches(other: Fighter) {
		if (other.dead || !other.firm || other.immune > 0) return false
		return this.inReach(other)
	}

	private inReach(other: Fighter) {
		const at = this.probe === other.slot ? this.shift : NOWHERE
		const x = this.me.place.x - other.place.x - at.x
		const z = this.me.place.z - other.place.z - at.z
		// The waterline is low even when the elbow clips a jumping heel.
		if (this.me.act.name === 'sluice' && this.probe !== other.slot && other.alt > 0.35) return false
		if (exactHypot(x, z) >= (this.me.carved || other.carved ? 5 : 4)) return false
		// A fin between them still stops the shoulder, even if the paw has passed its far edge.
		return !this.me.carved || this.me.contact.clear(this.me.rig.belly.at, other.rig.belly.at)
	}

	private trace(foes: readonly Fighter[], share: number) {
		this.root.between(this.me.rootBefore, this.me.blade.root, share)
		this.tip.between(this.me.tipBefore, this.me.blade.tip, share)
		this.end = 2
		this.wall = Option.none()
		this.best = 0
		for (const solid of this.me.contact.close) this.touch(solid)
		for (const hanging of this.me.contact.hanging) this.touch(hanging)
		for (const foe of foes) this.meet(foe, share)
	}

	// One of up to sixteen parts of the step: whether the blow ends in it.
	private cutAt(act: Act, foes: readonly Fighter[], nth: number, parts: number) {
		const share = nth / parts
		this.trace(foes, share)
		if (this.probe >= 0) {
			if (this.best < 0 && this.victim.slot === this.probe) this.me.missed(this.victim)
			return this.best < 0 || Option.isSome(this.wall)
		}
		this.breakThrough(foes, share)
		if (this.best < 0) this.strike(share)
		// Stone clips a claw's sweep but cannot rebound it like a blade.
		// Otherwise each tick of contact starts the same hit pause again.
		if (Option.isSome(this.wall) && !this.me.carved && this.me.act === act) {
			this.crash(Number.decrement(nth) / parts)
		}
		return this.best < 0 || Option.isSome(this.wall)
	}

	private get bearing() {
		return this.along.x ** 2 + this.along.z ** 2 > 0.04 ? exactAtan2(this.along.x, this.along.z) : this.me.yaw
	}
	private breakThrough(foes: readonly Fighter[], share: number) {
		while (
			Option.exists(
				this.wall,
				wall =>
					Option.getOrUndefined(this.me.land.breakage)?.hit(wall, this.me, this.chronicle, {angle: this.bearing}) ===
					true
			)
		) {
			this.trace(foes, share)
		}
	}
	private strike(share: number) {
		const where = new Vec().between(this.root, this.tip, this.bestAt)
		this.a.between(this.me.blade.root, this.me.blade.tip, this.bestAt)
		this.b.between(this.me.rootBefore, this.me.tipBefore, this.bestAt)
		const edge = new Vec().difference(this.a, this.b)
		if (edge.length() > 1e-6) edge.unit()
		const act: Act = this.me.act
		this.blow.land(this.me, this.victim, {edge, part: this.part, where})
		if (this.me.act !== act || Option.isSome(this.wall)) return
		if (!this.me.carved) this.me.blade.bite(smaller(1, share + 0.13 / larger(this.gone, 0.01)), this.me.last)
	}

	private crash(before: number) {
		const power: number = this.me.act.def.power
		this.a.between(this.root, this.tip, this.end)
		Option.map(this.wall, wall => Option.getOrUndefined(this.me.land.breakage)?.chip(wall, this.a, this.me.yaw))
		this.chronicle.say('wall', this.me, {along: this.wallNormal, at: this.a, power: this.power}).material =
			this.material
		this.me.blade.halt(before, 'rebound')
		this.me.slow = larger(this.me.slow, power > 5 ? this.me.feel.hitPause.walls : this.me.feel.hitPause.knocks)
		this.me.fast = 0
	}

	private cutsSolid(solid: Solid) {
		return (
			Option.getOrUndefined(this.me.land.breakage)?.stands(solid) !== false &&
			this.cut.through(solid, this.root, this.tip, Predicate.isNotUndefined(solid.stock) ? EDGE : 0) &&
			this.cut.from < this.end
		)
	}
	// It stops where it runs into something, and scrapes along the rest.
	private touch(solid: Solid) {
		if (!this.cutsSolid(solid)) return
		this.normal.set(this.cut.normal)
		if (-this.way.dot(this.normal) < 0.25 * this.gone || this.normal.length() === 0) {
			this.a.between(this.root, this.tip, (this.cut.from + this.cut.to) / 2)
			solid.gap(this.a.x, this.a.y, this.a.z, this.out)
			this.normal.put(this.out.x, this.out.y, this.out.z)
		}
		this.end = this.cut.from
		this.wall = Option.none()
		if (
			solid.stock?.hanging === true ||
			(this.cut.to - this.cut.from) * this.root.distance(this.tip) > 0.15 ||
			-this.way.dot(this.normal) > 0.34 * this.gone
		) {
			this.wall = Option.some(solid)
			this.material = structureOf(solid).material
			this.wallNormal.set(this.normal)
		} else if (this.probe < 0 && this.chronicle.clock - this.me.scraped > 40) {
			this.me.scraped = this.chronicle.clock
			this.a.between(this.root, this.tip, this.cut.from)
			const said = {along: this.normal, at: this.a, power: this.power}
			this.chronicle.say('scrape', this.me, said).material = structureOf(solid).material
		}
	}

	private meet(foe: Fighter, share: number) {
		Array.forEach(foe.rig.hurts, (part, index) => {
			if (this.me.act.def.iron || this.probe === foe.slot || !foe.tucks(index)) this.meetPart(foe, index, part, share)
		})
	}

	private get width() {
		if (this.me.carved) return this.me.kind.build === SENTINEL ? 0.32 : 0.21
		return this.me.kind.foe ? EDGE : EDGE + 0.06
	}

	private meetPart(foe: Fighter, index: number, part: Part, share: number) {
		const before = foe.partsBefore[index] ?? part
		this.a.between(before.a, part.a, share)
		this.b.between(before.b, part.b, share)
		if (this.probe === foe.slot) {
			this.a.add(this.shift)
			this.b.add(this.shift)
		}
		const thick = part.radius + this.width
		const gap = this.near.between(this.root, this.tip, this.a, this.b) - thick
		if (gap >= 0 || this.near.along >= this.end) return
		// A lunge can put even the hilt beyond a thin wall. The sweep starts at the hilt.
		if (this.isWalled(this.me.rig.chest.at, this.root)) return
		if (foe.isEdgeTo(this.me)) {
			this.slip(foe)
			return
		}
		if (gap < this.best) {
			this.best = gap
			this.bestAt = this.near.along
			this.part = index
			this.victim = foe
		}
	}

	// Turned to a line a cut meets nothing of it. That is told once.
	private slip(foe: Fighter) {
		if (this.me.act.slipped || this.probe >= 0) return
		this.me.act.slipped = true
		foe.pierce()
		this.a.between(this.root, this.tip, this.near.along)
		this.chronicle.say('through', this.me, {at: this.a}).target = foe.slot
	}
}

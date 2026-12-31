// A door in both hands. It carries them, not the other way round: it goes where the move wants it, as far as his arms and
// the walls let it, and the hands slide along its rim.
import {Array, Number, Option, Predicate, String, Tuple} from 'effect'

import type {Act} from './act.ts'
import {Barrier, FORE, LEAF} from './barrier.ts'
import {Blade} from './blade.ts'
import type {Build} from './builds.ts'
import {exactSin} from './exact.ts'
import {clamp, larger, lerp, smaller, smooth} from './math.ts'
import type {Arm} from './skeleton.ts'
import type {Solid} from './solid.ts'
import {FRONT, Quat, Vec} from './vector.ts'

const SIDES = [-1, 1] as const
// How often at most what holds it up or back is looked for again.
const FOUR = [0, 1, 2, 3] as const
const FIVE = [0, 1, 2, 3, 4] as const
const SIX = [0, 1, 2, 3, 4, 5] as const
const HALVINGS = [0, 1, 2, 3, 4, 5, 6, 7] as const
// Metres above his feet up to which a wall holds the near edge up.
const COPING = 0.91
// How thick each joint of a trunk is for the door: hips, belly, chest, neck, head and the shoulders.
const JOINTS = [0.12, 0.12, 0.14, 0.12, 0.14, 0.09, 0.09] as const
const DOZEN = Array.range(0, 11)
// Where its bone is, seen from the middle of its two leaves.
const BONE = new Vec(0.56, 0, 0.35)
// The ways out of it, first along its own axes, then as he stands.
const AXES = Array.flatMap([new Vec(1, 0, 0), new Vec(0, 1, 0), new Vec(0, 0, 1)], axis => [
	axis,
	new Vec().scaled(axis, -1)
])
const WAYS = Array.map(
	[
		new Vec(0, 1, 0),
		new Vec(0, 0, 1),
		new Vec(0, 0, -1),
		new Vec(1, 0, 0),
		new Vec(-1, 0, 0),
		new Vec(1, 0.5, 0),
		new Vec(-1, 0.5, 0),
		new Vec(0, 0.5, 1),
		new Vec(0, 0.5, -1)
	],
	way => way.unit()
)

// The part of a line through the door's own axis on which a joint is inside it.
function inside(at: number, along: number, wide: number) {
	if (Math.abs(along) < 1e-8) return Math.abs(at) > wide ? Tuple.make(1, 0) : Tuple.make(-Infinity, Infinity)
	const from = (at - wide) / along
	const to = (at + wide) / along
	return Tuple.make(smaller(from, to), larger(from, to))
}

export class Slab extends Blade {
	// It met a wall in this step, which throws it back.
	rebounds = false
	private readonly barrier = new Barrier()
	private floor = -Infinity
	// How far dead hands have let go.
	private loose = 0
	private readonly nearHand = new Vec()
	private readonly farHand = new Vec()
	private readonly at = new Vec()
	private readonly bone = new Vec()
	private readonly by = new Vec()
	private readonly goal = new Vec()
	private readonly goalTurn = new Quat()
	private readonly joints = Array.map(JOINTS, radius => ({at: new Vec(), radius}))
	private readonly best = new Vec()
	private readonly spot = new Vec()
	private readonly tried = new Quat()
	private readonly way = new Vec()

	private get solids() {
		return this.body.contact.close
	}

	private get swings() {
		const act: Act = this.body.act
		return String.isNonEmpty(act.def.gate) && !act.boom && act.t >= act.def.bite[0] && act.t <= act.def.bite[1]
	}

	private get arms() {
		const [left, right] = this.body.rig.arms
		return Tuple.make({arm: left, hand: this.nearHand}, {arm: right, hand: this.farHand})
	}

	private barred(place: Vec, turn: Quat, above = 0.05) {
		return this.barrier.first(this.solids, {above: this.body.place.y + above, place, turn})
	}

	override wield(dt: number) {
		const rig = this.body.rig
		this.rebounds = false
		this.body.feet.stand(dt)
		this.turn.product(this.body.bearing.heading, this.body.bearing.bladeTurn)
		this.held.set(this.body.bearing.now.grip).turn(this.body.bearing.heading).add(this.body.place)
		this.held.y += this.body.alt + this.body.ground.ride
		this.loose = this.body.dead ? smooth(this.body.act.t, 0.1, 0.39) : 0
		if (this.body.act.def.lying && this.body.ground.along > 0.002) {
			const tilt = this.body.ground.slopeTilt
			const y = this.body.place.y + this.body.ground.ride
			this.held
				.put(this.held.x - this.body.place.x, this.held.y - y, this.held.z - this.body.place.z)
				.turn(tilt)
				.put(this.held.x + this.body.place.x, this.held.y + y, this.held.z + this.body.place.z)
			this.turn.product(tilt, this.turn)
		}
		this.slide()
		rig.root()
		this.support()
		this.reachFor()
		this.support()
		this.held.y = larger(this.held.y, this.floor)
		if (!this.body.first) {
			this.ease(dt)
			this.support()
			this.held.y = larger(this.held.y, this.floor)
		}
		if (Array.isReadonlyArrayNonEmpty(this.solids)) this.guide()
		this.take()
		this.openUp()
		for (const arm of rig.arms) arm.reachOut()
		rig.solid()
		rig.lies = this.body.act.def.lying
		this.hang(dt)
		if (this.loose === 0) this.tighten()
		this.mark(dt)
		if (this.body.first) this.remember()
	}

	// Right slides along the rim and round the corner. Left swings free behind the leaf and comes back under the rim as the
	// weight reaches his shoulder.
	private slide() {
		const palm: Vec = this.body.bearing.now.palm
		const swap = clamp(palm.x)
		const lower = smooth(swap, 0.42, 0.95)
		this.farHand.put(lerp(0.96, 0.27, lower), lerp(palm.y, 1.36, smooth(swap, 0.18, 0.42)), -0.13).turn(this.turn)
		this.nearHand
			.put(lerp(0.96, -0.88, smooth(swap, 0.18, 1)), palm.z, -0.13 - 0.46 * exactSin(swap * Math.PI))
			.turn(this.turn)
	}

	// None of its corners goes into the ground.
	private support() {
		const margin = 0.015 / this.body.rig.normal.y
		this.floor = Array.reduce(SIDES, -Infinity, (most, x) =>
			Array.reduce(SIDES, most, (high, y) =>
				Array.reduce([-0.19, 0.36] as const, high, (top, z) => {
					const corner = this.spot.put(x * 1.04, y * 1.42, z).turn(this.turn)
					const wx = this.held.x + corner.x
					const wz = this.held.z + corner.z
					const ground = this.body.ground.beneath(wx, wz)
					const low = this.body.rig.lies ? larger(ground, this.body.rig.low(this.at.put(wx, 0, wz))) : ground
					return larger(top, low - corner.y + margin)
				})
			)
		)
	}

	private reachFor() {
		const s: Build = this.body.rig.build
		const far = s.arm + s.fore + s.hand - (String.isEmpty(this.body.act.def.gate) ? 0.105 : 0.035) + 0.055 * s.k
		for (const _ of FIVE) {
			for (const one of this.arms) this.drawIn(one, far)
			this.held.y = larger(this.held.y, this.floor)
		}
	}

	private drawIn(one: Slab['arms'][number], far: number) {
		const away = this.spot.sum(this.held, one.hand).add(one.arm.origin, -1)
		const length = away.length()
		if (length > far) this.held.add(away, ((1 - this.loose) * (far - length)) / length)
	}

	// It comes off a body at the speed of its free swing and never snaps back. Bracing can move the chest without the feet:
	// that does not add up beyond the reach of an arm.
	private ease(dt: number) {
		const s: Build = this.body.rig.build
		const distance = this.heldBefore.distance(this.held)
		const most = larger(larger(0.02, 25 * dt), distance - s.arm - s.fore)
		if (distance <= most) return
		this.held.between(this.heldBefore, this.held, most / distance)
		this.held.y = larger(this.held.y, this.floor)
	}

	// At rest a kerb, step or low wall holds up the near edge, and it slides along what is high. Only a swing rebounds.
	private guide() {
		if (!this.swings || this.body.act.def.gate !== 'down') {
			Array.every(SIX, () => this.giveWay())
		}
		if (this.body.first) return
		// Both the way of its middle and its turn are swept: it never jumps a narrow post when it would be clear beyond.
		const far = this.held.distance(this.heldBefore) + this.turn.angle(this.turnBefore) * 1.8
		const parts = clamp(Math.ceil(far / 0.14), 1, 40)
		Array.some(Array.range(1, parts), nth => this.stops(nth, parts))
	}

	private giveWay() {
		return Option.exists(this.barred(this.held, this.turn), solid => {
			if (this.isLow(solid)) {
				this.held.y += solid.y1 - this.barrier.bottom + 0.02
				this.floor = this.held.y
				return true
			}
			if (this.swings && !this.body.first) return false
			this.held.add(this.barrier.push, this.barrier.depth + 0.003)
			return true
		})
	}

	private isLow(solid: Solid) {
		return solid.y1 <= this.body.place.y + COPING
	}

	private along(share: number) {
		return this.barred(
			this.goal.between(this.heldBefore, this.held, share),
			this.goalTurn.blend(this.turnBefore, this.turn, share)
		)
	}

	private stops(nth: number, parts: number) {
		const met = Option.getOrUndefined(this.along(nth / parts))
		if (Predicate.isUndefined(met) || this.isLifted(met, nth / parts)) return false
		const share = Array.reduce(HALVINGS, {from: Number.decrement(nth) / parts, to: nth / parts}, (span, _) => {
			const middle = (span.from + span.to) / 2
			return Option.isSome(this.along(middle)) ? {from: span.from, to: middle} : {from: middle, to: span.to}
		}).from
		const swings = this.swings
		this.held.between(this.heldBefore, this.held, share)
		this.turn.blend(this.turnBefore, this.turn, share)
		this.slide()
		this.rebounds = swings
		return true
	}

	// The middle of a turn can graze a coping that both ends clear: the lower rim stays above it.
	private isLifted(solid: Solid, share: number) {
		if (!this.isLow(solid) || (this.swings && this.body.act.def.gate === 'down')) return false
		const lift = (solid.y1 - this.barrier.bottom + 0.015) / share
		if (lift >= 0.32) return false
		this.held.y += lift
		if (Option.isNone(this.along(share))) {
			this.floor = larger(this.floor, this.held.y)
			return true
		}
		this.held.y -= lift
		return false
	}

	private take() {
		for (const one of this.arms) one.arm.grip.sum(this.held, one.hand)
	}

	// Dead hands fall away to the ground.
	private openUp() {
		if (this.loose === 0) return
		const clearance = 0.19 / this.body.rig.normal.y
		for (const arm of this.body.rig.arms) {
			this.at
				.put(arm.side === 1 ? 0.53 : -0.55, -1.28, 1.02)
				.turn(this.body.bearing.heading)
				.add(arm.origin)
			const targetFloor = larger(this.body.ground.beneath(this.at.x, this.at.z), this.body.rig.low(this.at))
			this.at.y = larger(this.at.y, targetFloor + clearance)
			arm.grip.between(arm.grip, this.at, this.loose)
			const gripFloor = larger(this.body.ground.beneath(arm.grip.x, arm.grip.z), this.body.rig.low(arm.grip))
			arm.grip.y = larger(arm.grip.y, gripFloor + clearance)
		}
	}

	private hang(dt: number) {
		this.bone.scaled(BONE, -1).turn(this.turn).add(this.held)
		this.body.rig.hold(this.bone, this.turn, dt)
	}

	// The wrists trail a fast turn of the leaf. At coarse steps a hand can point across the rim and not towards it: the door
	// comes back to arm's length.
	private tighten() {
		const reach = this.body.rig.build.arm + this.body.rig.build.fore - 0.002
		for (const _ of FOUR) {
			if (!Array.reduce(this.body.rig.arms, false, (some, arm) => this.comesBack(arm, reach) || some)) return
			this.take()
			for (const arm of this.body.rig.arms) arm.reachOut()
			this.hang(0)
		}
	}

	private comesBack(arm: Arm, reach: number) {
		const line = this.way.difference(arm.hand.at, arm.upper.at)
		const length = line.length()
		if (length <= reach) return false
		this.goal.sum(this.held, line, (reach - length) / length)
		this.goal.y = larger(this.goal.y, this.floor)
		if (Option.isSome(this.barred(this.goal, this.turn))) return false
		this.held.set(this.goal)
		return true
	}

	// Its two ends, for the marks it leaves.
	private ends() {
		this.root.put(0, 1.4, 0.24).turn(this.turn).add(this.held)
		this.tip.put(0, -1.4, 0.24).turn(this.turn).add(this.held)
	}

	private mark(dt: number) {
		this.at.set(this.tip)
		this.ends()
		this.tipSpeed.difference(this.tip, this.at).scale(1 / larger(dt, 1e-5))
	}

	private takeAlong(by: Vec) {
		this.held.add(by)
		for (const arm of this.body.rig.arms) arm.grip.add(by)
	}

	private sits() {
		this.ends()
		this.hang(0)
	}

	// Another body or a wall can still push him after it was placed: it leaves the wall before its blow counts, and takes
	// both hands along.
	unpin() {
		if (Option.isNone(this.barred(this.held, this.turn))) return
		this.spot.set(this.held)
		Array.some(DOZEN, () => {
			this.held.add(this.barrier.push, this.barrier.depth + 0.003)
			return Option.isNone(this.barred(this.held, this.turn))
		})
		// Wedged between two faces it goes back to where it was last clear.
		if (this.wedged && Option.isNone(this.barred(this.heldBefore, this.turnBefore))) {
			for (const arm of this.body.rig.arms) {
				this.at.difference(arm.grip, this.spot)
				arm.grip.unturned(this.turn, this.at).turn(this.turnBefore).add(this.heldBefore)
			}
			this.held.set(this.heldBefore)
			this.turn.set(this.turnBefore)
		} else {
			this.by.difference(this.held, this.spot)
			for (const arm of this.body.rig.arms) arm.grip.add(this.by)
		}
		this.sits()
	}

	private get wedged() {
		return this.held.distance(this.spot) > 0.2 || Option.isSome(this.barred(this.held, this.turn))
	}

	// How far it went in this step, its turn counted at the rim.
	get gone() {
		return this.held.distance(this.heldBefore) + this.turnBefore.angle(this.turn) * 1.8
	}

	// A place of the world at a moment of the step, seen from the middle of the leaf.
	seen(out: Vec, place: Vec, share: number) {
		this.goal.between(this.heldBefore, this.held, share)
		this.goalTurn.blend(this.turnBefore, this.turn, share)
		return out.unturned(this.goalTurn, this.at.difference(place, this.goal))
	}

	// And back into the world, with the way it went since the step began.
	met(place: Vec, share: number) {
		const where = new Vec()
			.turned(this.tried.blend(this.turnBefore, this.turn, share), place)
			.add(this.goal.between(this.heldBefore, this.held, share))
		const before = this.at.turned(this.turnBefore, place).add(this.heldBefore)
		return {edge: new Vec().difference(where, before).unit(), where}
	}

	// Its lower edge points there once it lies.
	get lies() {
		return this.way.put(0, -1, 0).turn(this.turn)
	}

	// Wood is solid between blows too: it leaves a trunk by its nearest rim, whether it lies on somebody or stands in him.
	makeRoom(joints: readonly {readonly at: Vec}[], options: {readonly pressing: boolean}) {
		if (!this.touches(joints)) return false
		if (
			Array.reduce([...AXES, ...WAYS], Infinity, (least, way, nth) => {
				if (nth < AXES.length) this.way.set(way)
				else this.way.unturned(this.turn, this.by.turned(this.body.bearing.heading, way))
				const by = this.by.turned(this.turn, this.way)
				const far = this.leaves()
				if (far * by.y < -0.003) return least
				const down = options.pressing && by.y < 0.65 ? 0.4 : 0
				by.scale(far)
				this.goal.sum(this.held, by)
				const score = this.goal.distance(this.heldBefore) + far * 0.45 + this.stretch(by) * 5 + down
				if (score >= least || Option.isSome(this.barred(this.goal, this.turn))) return least
				this.best.set(by)
				return score
			}) === Infinity
		) {
			return false
		}
		this.takeAlong(this.best)
		return true
	}

	private touches(joints: readonly {readonly at: Vec}[]) {
		return Array.reduce(this.joints, false, (some, joint, nth) => {
			const from = joints[nth]
			if (Predicate.isUndefined(from)) return some
			joint.at.unturned(this.turn, this.at.difference(from.at, this.held)).add(FRONT, -FORE)
			const x = larger(0, Math.abs(joint.at.x) - LEAF.x)
			const y = larger(0, Math.abs(joint.at.y) - LEAF.y)
			const z = larger(0, Math.abs(joint.at.z) - LEAF.z)
			return some || x * x + y * y + z * z < joint.radius * joint.radius
		})
	}

	// How far along `way` it is clear of all of them.
	private leaves() {
		return (
			Array.reduce(this.joints, 0, far =>
				Array.reduce(this.joints, far, (most, joint) => {
					const x = inside(joint.at.x, this.way.x, LEAF.x + joint.radius)
					const y = inside(joint.at.y, this.way.y, LEAF.y + joint.radius)
					const z = inside(joint.at.z, this.way.z, LEAF.z + joint.radius)
					const from = larger(larger(x[0], y[0]), z[0])
					const to = smaller(smaller(x[1], y[1]), z[1])
					return from <= most + 0.003 && to > most && from <= to ? to : most
				})
			) + 0.003
		)
	}

	private stretch(by: Vec) {
		return Array.reduce(this.body.rig.arms, 0, (most, arm) =>
			larger(most, this.at.sum(arm.hand.at, by).distance(arm.upper.at) - 1.837)
		)
	}

	// Somebody or a wall holds it off its way: each hand slides along the rim before a forearm grows longer. Seen from the
	// door the wrist's reach is a ball, which cuts one piece out of each edge.
	regrip(options: {readonly moved: boolean}) {
		if (options.moved) this.sits()
		const reach = this.body.rig.build.arm + this.body.rig.build.fore - 0.002
		if (
			Array.reduce(this.body.rig.arms, false, (some, arm) => {
				if (arm.upper.at.distance(arm.hand.at) <= reach) return some
				this.slideHand(arm, reach)
				return true
			})
		) {
			this.hang(0)
		}
	}

	private slideHand(arm: Arm, reach: number) {
		const grip = this.spot.unturned(this.turn, this.at.difference(arm.grip, this.held))
		this.at.sum(arm.upper.at, arm.grip).add(arm.hand.at, -1).add(this.held, -1)
		const middle = this.way.unturned(this.turn, this.at)
		const deep = grip.z - middle.z
		if (
			Array.reduce(
				[
					{edge: 0.96, long: 1.36, side: true},
					{edge: 1.36, long: 0.96, side: false}
				],
				Infinity,
				(least, rim) =>
					Array.reduce(SIDES, least, (cost, sign) => {
						const across = sign * rim.edge - (rim.side ? middle.x : middle.y)
						const rest = reach * reach - across * across - deep * deep
						if (rest < 0) return cost
						const at = rim.side ? middle.y : middle.x
						const low = larger(-rim.long, at - Math.sqrt(rest))
						const high = smaller(rim.long, at + Math.sqrt(rest))
						if (high < low) return cost
						const along = clamp(rim.side ? grip.y : grip.x, low, high)
						if (rim.side) this.goal.put(sign * rim.edge, along, grip.z)
						else this.goal.put(along, sign * rim.edge, grip.z)
						const far = this.goal.distance(grip)
						if (far >= cost) return cost
						this.best.set(this.goal)
						return far
					})
			) < Infinity
		) {
			arm.grip.turned(this.turn, this.best).add(this.held)
			return
		}
		// A corner can leave one hand short of the rim: it lets go while the other carries the weight.
		const line = this.at.difference(arm.hand.at, arm.upper.at)
		arm.grip.add(line, Number.decrement(reach / line.length()))
	}

	// Whether the way of a blow is free before he commits to it. A thrust fits under a balcony or beside a wall where a lift
	// or a sweep would hit it on the way up.
	override hasRoomFor(name: string) {
		const def = this.body.kind.motions[name]
		if (Predicate.isUndefined(def)) return false
		if (Array.isReadonlyArrayEmpty(this.solids)) return true
		return Array.every(def.keys.poses, key => {
			if (key.t === 0 || key.t > def.bite[1]) return true
			this.goal.set(key.pose.grip).turn(this.body.bearing.heading).add(this.body.place)
			this.tried.euler(key.pose.blade.x, key.pose.blade.y, key.pose.blade.z)
			return Option.isNone(this.barred(this.goal, this.goalTurn.product(this.body.bearing.heading, this.tried), COPING))
		})
	}

	// It is out of the walls already.
	override free() {
		this.ends()
	}

	protected override settle() {
		this.slide()
		this.take()
		for (const arm of this.body.rig.arms) arm.reachOut()
		this.sits()
	}
}

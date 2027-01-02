// A remote friend as he is shown: what is over of him, from pose to pose, and a little beyond when news is late.
import {Array, Function, Number, Option, pipe} from 'effect'

import {Act} from './act.ts'
import type {ActorView} from './actor.ts'
import {Chronicle} from './events.ts'
import {exactExp, exactHypot} from './exact.ts'
import {Fighter} from './fighter.ts'
import type {Mark} from './frame.ts'
import type {Handling} from './handling.ts'
import {HERO_KIND} from './kinds.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land} from './land.ts'
import {clamp, f64, isFiniteNumber, larger, lerp, smaller, wrap} from './math.ts'
import {catchUp} from './playback.ts'
import {Ring} from './ring.ts'
import {Way} from './solid.ts'
import {Quat, Vec} from './vector.ts'
import {HZ} from './wire.ts'

// Poses kept of him: at sixty a second, over two seconds.
const POSES = 128
// Numbers in one.
const VALUES = 256
// Seconds he goes on at full speed without news. Then he slows down, and never gets further than twice as far.
const COASTS = 0.1
// Metres in a picture, over what he walks, by which he comes back to where he really was.
const BLEEDS = 0.014
// Metres a second squared at which he falls without news: less than he does.
const GRAVITY = 17
// The most a dash moves him, which his speed does not tell.
const DASH_SPEED = 21
const TURN_A = new Quat()
const TURN_B = new Quat()

export type Life = {readonly down: boolean; readonly immune: number; readonly life: number}

// Whether he lives, and what is left of him: only the server says, or as long as it has not, the copy of what is over.
export function lifeOf(mark: Mark, closed: ActorView): Life {
	if (mark.on) return {down: mark.down, immune: mark.immune, life: mark.life}
	return {down: closed.down, immune: closed.immune, life: closed.hp / larger(1, closed.full)}
}

class Pose {
	act = ''
	gust = 0
	life: Life = {down: false, immune: 0, life: 1}
	returned = -Infinity
	tick = -Infinity
	towed = false
	readonly place = new Vec()
	readonly values = new Float64Array(VALUES)
	readonly velocity = new Vec()
}

// One number after the other, like a tape: written into a pose, or read from between two of them.
class Reel {
	private nth = 0
	private writes = false
	private from = new Pose()
	private to = this.from
	private share = 1

	write(pose: Pose) {
		this.nth = 0
		this.writes = true
		this.to = pose
	}

	read(from: Pose, to: Pose, share: number) {
		this.nth = 0
		this.writes = false
		this.from = from
		this.to = to
		this.share = share
	}

	get nearer() {
		return this.share >= 0.5 ? this.to : this.from
	}

	private next() {
		this.nth += 1
		return Number.decrement(this.nth)
	}

	num(value: number) {
		const at = this.next()
		if (!this.writes) return lerp(f64(this.from.values, at), f64(this.to.values, at), this.share)
		this.to.values[at] = value
		return value
	}

	angle(value: number) {
		const at = this.next()
		const from = f64(this.from.values, at)
		if (!this.writes) return from + wrap(f64(this.to.values, at) - from) * this.share
		this.to.values[at] = value
		return value
	}

	// Of the nearer one: nothing lies between the two.
	pick(value: number) {
		const at = this.next()
		if (!this.writes) return f64(this.nearer.values, at)
		this.to.values[at] = value
		return value
	}

	flag(value: {readonly on: boolean}) {
		return this.pick(value.on ? 1 : 0) === 1
	}

	nums<Name extends string>(one: Record<Name, number>, ...names: readonly Name[]) {
		const into: Record<string, number> = one
		for (const name of names) into[name] = this.num(one[name])
	}

	picks<Name extends string>(one: Record<Name, number>, ...names: readonly Name[]) {
		const into: Record<string, number> = one
		for (const name of names) into[name] = this.pick(one[name])
	}

	vec(value: Vec) {
		value.put(this.num(value.x), this.num(value.y), this.num(value.z))
	}

	turn(value: Quat) {
		const x = this.next()
		const y = this.next()
		const z = this.next()
		const w = this.next()
		if (this.writes) {
			this.to.values.set([value.x, value.y, value.z, value.w], x)
			return
		}
		const from: Float64Array = this.from.values
		const to: Float64Array = this.to.values
		TURN_A.put(f64(from, x), f64(from, y), f64(from, z), f64(from, w))
		TURN_B.put(f64(to, x), f64(to, y), f64(to, z), f64(to, w))
		value.blend(TURN_A, TURN_B, this.share)
	}
}

// All of a body that is seen.
function reelBody(of: Fighter, reel: Reel) {
	const body: Fighter = of
	reel.vec(body.place)
	reel.vec(body.velocity)
	reel.vec(body.hook.at)
	reel.nums(body, 'alt', 'fast', 'hp', 'ink', 'slack', 'time', 'vy')
	reel.nums(body.ground, 'ride', 'rise')
	// The slope his cloth and ribbons lie on.
	reel.nums(body.rig, 'ground')
	reel.nums(body.rig.slope, 'x', 'z')
	reel.picks(body, 'begun', 'full')
	reel.picks(body.act, 'dir', 'held', 'level', 'rate', 't')
	reel.picks(body.hook, 'who')
	body.yaw = reel.angle(body.yaw)
	body.act.let = reel.flag({on: body.act.let})
	body.hook.pulls = reel.flag({on: body.hook.pulls})
	for (const bone of body.rig.bones) {
		reel.vec(bone.at)
		reel.turn(bone.turn)
	}
	for (const solid of body.rig.solids) {
		reel.vec(solid.a)
		reel.vec(solid.b)
	}
}

function rulesSpeed(body: Fighter, options: {readonly towed: boolean}) {
	const ground: Handling['ground'] = body.feel.ground
	const horiz = exactHypot(body.velocity.x, body.velocity.z)
	const climb = body.alt <= 0 && Math.abs(body.ground.ride) >= 0.44 ? ground.follows + ground.followsRun * horiz : 0
	const vy = larger(Math.abs(body.vy + body.ground.rise), climb)
	const v = exactHypot(body.velocity.x, vy, body.velocity.z)
	if (body.act.flies || options.towed) return larger(v, body.feel.hook.speedMost)
	return body.act.def.dash ? larger(v, DASH_SPEED) : v
}

// Largest drawn displacement beyond the faster of two consecutive speeds.
export class DrawnSteps {
	returned = -Infinity
	private readonly previous = new Vec()
	private speed = 0
	private ready = false
	private peak = 0

	reset() {
		this.ready = false
	}

	sample(at: Vec, speed: number, returned: number, dt: number) {
		if (this.ready && returned === this.returned && dt > 0) {
			const over =
				exactHypot(at.x - this.previous.x, at.y - this.previous.y, at.z - this.previous.z) -
				larger(larger(speed, this.speed), 0.5) * dt
			if (over > this.peak) this.peak = over
		}
		this.previous.set(at)
		this.speed = speed
		this.returned = returned
		this.ready = true
	}

	take(window: {readonly ends: boolean}) {
		const peak = this.peak
		if (window.ends) this.peak = 0
		return peak
	}
}

export class Puppet {
	readonly at = new Vec()
	readonly body: Fighter
	down = false
	life = 1
	on = false
	readonly steps = new DrawnSteps()

	private readonly land: Land
	private readonly reel = new Reel()
	private readonly ring = new Ring(POSES, () => new Pose())
	private towed = false
	private gust = 0
	private puffed = -Infinity
	// What is still left of where he was shown without news.
	private readonly off = new Vec()
	// The step he is shown at, which comes back to everybody's after he went on without news.
	private tick = -Infinity
	// Where he is without news, since when, and how high above it.
	private readonly coastAt = new Vec()
	private coastSec = 0
	private coastAlt = 0
	private coastVy = 0
	private readonly shift = new Vec()
	private readonly way = new Vec()

	constructor(slot: number, land: Land) {
		this.land = land
		this.body = new Fighter(
			{chronicle: new Chronicle(), kind: HERO_KIND, land, other: Function.constant(Option.none()), slot},
			{seed: slot * 3.1 + 0.1, x: 0, y: 0, yaw: 0, z: 0}
		)
	}

	hide() {
		this.on = false
		this.ring.clear()
		this.gust = 0
		this.puffed = -Infinity
		this.steps.reset()
		this.coastSec = 0
		this.off.put(0, 0, 0)
		this.tick = -Infinity
	}

	get ink() {
		return this.body.ink
	}

	get speed() {
		return rulesSpeed(this.body, {towed: this.towed})
	}

	// The first step there is a pose of.
	get oldest() {
		return this.ring.count === 0 ? Infinity : this.ring.oldest.tick
	}

	record(tick: number, fighter: Fighter, life: Life) {
		const last: Pose = this.ring.newest
		if (this.ring.count > 0 && last.returned === fighter.ground.returned && tick - last.tick < 2) return
		const pose = this.ring.next()
		pose.tick = tick
		pose.returned = fighter.ground.returned
		pose.act = fighter.act.name
		pose.life = life
		pose.towed = fighter.hook.towed
		pose.place.set(fighter.place)
		pose.velocity.set(fighter.velocity)
		// Nothing clears it here: it blows once as it rises.
		pose.gust = fighter.gust > this.gust ? fighter.gust : 0
		this.gust = fighter.gust
		this.reel.write(pose)
		reelBody(fighter, this.reel)
	}

	sample(tick: number, dt: number) {
		this.on = this.ring.count > 0
		if (!this.on) return
		this.body.clock = tick / HZ
		const latest = this.ring.newest
		const target = this.converge(tick, dt)
		// Without news he goes on. Any news ends that, even if it is late itself: it may say that he turned or stopped.
		if (target > latest.tick && (this.coastSec === 0 || this.tick === latest.tick)) {
			this.coast(latest, target, dt)
		} else if (this.coastSec === 0 || this.exitCoast(tick, latest, dt)) {
			if (this.tick === -Infinity) this.tick = target
			this.show(this.tick)
			this.bleed(dt)
		}
		this.finish(dt)
	}

	private converge(tick: number, dt: number) {
		if (this.coastSec > 0 || this.tick === -Infinity) return tick
		const off = tick - (this.tick + dt * HZ)
		if (Math.abs(off) <= 0.05) {
			this.tick = tick
			return tick
		}
		const rate = off > 0 ? smaller(catchUp(this.speed, dt), 1 + off * 0.04) : larger(0.85, 1 + off * 0.04)
		const next = this.tick + dt * HZ * rate
		this.tick = off > 0 ? smaller(tick, next) : larger(tick, next)
		return this.tick
	}

	// News again: from the pose nearest to where he is shown. Whether he is back among the poses.
	private exitCoast(tick: number, latest: Pose, dt: number) {
		const matched = this.matchCoast(tick, latest.tick)
		const next = matched + dt * HZ
		// Wait for forward progress before correcting a moving friend. A still
		// one always matches the newest pose, so waiting would freeze it. So does one who
		// now walks slowly and was shown far ahead: for him it ends after a while.
		if (next > latest.tick && this.coastSec < 6 * COASTS && exactHypot(latest.velocity.x, latest.velocity.z) > 0.15) {
			this.coast(latest, next, dt)
			return false
		}
		this.show(matched)
		this.off.put(
			this.coastAt.x - this.body.place.x,
			this.coastAt.y + this.coastAlt - (this.body.place.y + this.body.alt + this.body.ground.ride),
			this.coastAt.z - this.body.place.z
		)
		this.tick = smaller(next, latest.tick)
		this.coastSec = 0
		return true
	}

	private matchCoast(from: number, to: number) {
		const best = {far: Infinity, tick: from}
		const earliest = larger(this.oldest, from - 36)
		for (const nth of Array.range(0, Number.decrement(this.ring.count))) {
			const pose = this.ring.ago(nth)
			const far = exactHypot(pose.place.x - this.coastAt.x, pose.place.z - this.coastAt.z)
			if (
				far < best.far &&
				pose.returned === this.steps.returned &&
				Number.between(pose.tick, {maximum: to, minimum: earliest})
			) {
				best.far = far
				best.tick = pose.tick
			}
		}
		return best.tick
	}

	// On as he went, for a moment.
	private coast(latest: Pose, tick: number, dt: number) {
		const first = this.coastSec === 0
		if (first) this.beginCoast(latest)
		this.tick = latest.tick
		const step = first ? smaller(dt, (tick - latest.tick) / HZ) : dt
		this.coastSec += step
		this.advanceCoast(step)
	}

	private beginCoast(latest: Pose) {
		this.showBetween(latest, latest, 1)
		this.move(this.off)
		this.off.put(0, 0, 0)
		this.coastAt.put(this.body.place.x, this.body.place.y + this.body.ground.ride, this.body.place.z)
		this.coastAlt = this.body.alt
		this.coastVy = this.body.vy
	}

	private advanceCoast(dt: number) {
		const slows = exactExp(smaller(0, 1 - this.coastSec / COASTS))
		const at: Vec = this.coastAt
		const to = this.slide(dt, slows)
		const floor = this.land.floor(to.x, to.z, at.y)
		const up = isFiniteNumber(floor) && Math.abs(floor - at.y) < 0.8 ? clamp(floor - at.y, -4 * dt, 4 * dt) : 0
		const was = this.coastAlt
		this.fall(dt)
		this.body.ground.rise = up / dt
		to.y = at.y + up
		const dx = to.x - at.x
		const dz = to.z - at.z
		at.set(to)
		// A jump lifts the body, not the floor under it.
		this.move(this.shift.put(dx, up + this.coastAlt - was, dz), up)
		this.body.alt = this.coastAlt
		this.body.vy = this.coastVy
		this.body.time += dt * slows
	}

	private fall(dt: number) {
		if (this.coastAlt <= 0 && this.coastVy <= 0) return
		this.coastVy -= GRAVITY * dt
		this.coastAlt = larger(0, this.coastAlt + this.coastVy * dt)
		if (this.coastAlt === 0) this.coastVy = 0
	}

	// On by the speed he is shown at. Walls stop only the part of the way that goes into them, over and over for a corner,
	// and all of it where that leaves no way. He comes up to one ever slower: he may have turned before it.
	private slide(dt: number, slows: number) {
		const at = this.coastAt
		const way = this.way.put(0, 0, 0).add(this.body.velocity, dt * slows)
		const y = at.y + this.coastAlt
		const reach = exactHypot(way.x, way.z) / 2 + BODY_RADIUS + 0.15
		// Seen from where he is, so that no step is long enough to come out behind one.
		const walls = pipe(
			this.land.near(at.x + way.x / 2, at.z + way.z / 2, reach),
			Array.filter(solid => solid.y1 > y && solid.y0 <= y + 2),
			Array.map(solid => {
				const out = solid.away(at.x, at.z, new Way())
				return {most: smaller(1, 12 * dt) * larger(0, out.d - BODY_RADIUS), out}
			})
		)
		for (const wall of [...walls, ...walls, ...walls]) {
			const by = larger(0, -(way.x * wall.out.x + way.z * wall.out.z) - wall.most)
			way.x += by * wall.out.x
			way.z += by * wall.out.z
		}
		const isShut = Array.some(walls, wall => -(way.x * wall.out.x + way.z * wall.out.z) > wall.most + 1e-4)
		return this.shift.sum(at, way, isShut ? 0 : 1)
	}

	private show(tick: number) {
		this.ring.around(tick)
		// Never between two poses with a rescue in between.
		if (this.ring.from.returned === this.ring.to.returned) {
			this.showBetween(this.ring.from, this.ring.to, this.ring.share)
		} else {
			this.showBetween(this.ring.to, this.ring.to, 1)
		}
	}

	private showBetween(from: Pose, to: Pose, share: number) {
		const body: Fighter = this.body
		this.reel.read(from, to, share)
		const nearer: Pose = this.reel.nearer
		if (body.act.name !== nearer.act) body.act = new Act(nearer.act, body.kind.motions[nearer.act])
		reelBody(body, this.reel)
		body.rig.slope.atX = body.place.x
		body.rig.slope.atZ = body.place.z
		body.ground.returned = to.returned
		body.dead = nearer.life.down
		body.immune = nearer.life.immune
		if (nearer.gust > 0 && nearer.tick > this.puffed) {
			body.gust = nearer.gust
			this.puffed = nearer.tick
		}
		this.towed = from.towed || to.towed
		this.life = lerp(from.life.life, to.life.life, share)
		this.down = nearer.life.down
	}

	private bleed(dt: number) {
		const far = this.off.length()
		// Never glide there after a rescue or from far away.
		if (!Number.between(far, {maximum: 6, minimum: 1e-4}) || this.body.ground.returned !== this.steps.returned) {
			this.off.put(0, 0, 0)
			return
		}
		const most = smaller(BLEEDS, larger(0.005, this.speed * dt * 0.45))
		this.off.scale((far - smaller(far, most)) / far)
		this.move(this.off)
	}

	private move(by: Vec, rise = by.y) {
		const rig: Fighter['rig'] = this.body.rig
		this.body.place.put(this.body.place.x + by.x, this.body.place.y + rise, this.body.place.z + by.z)
		rig.ground += rise
		rig.slope.atX += by.x
		rig.slope.atZ += by.z
		for (const bone of rig.bones) bone.at.add(by)
		for (const solid of rig.solids) {
			solid.a.add(by)
			solid.b.add(by)
		}
	}

	private finish(dt: number) {
		this.body.sampleEnv()
		const y = this.body.place.y + this.body.alt + this.body.ground.ride
		this.at.put(this.body.place.x, y, this.body.place.z)
		this.steps.sample(this.at, this.speed, this.body.ground.returned, dt)
	}
}

// Confirmed-time pose buffer and smooth interpolation for a remote friend.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {Act} from './act.ts'
import type {ActorView} from './actor.ts'
import {HERO_KIND} from './body.ts'
import {Chronicle} from './events.ts'
import {exactExp, exactHypot} from './exact.ts'
import {Fighter} from './fighter.ts'
import type {Mark} from './frame.ts'
import type {Friend} from './game.ts'
import {HOOK_SPEED} from './hook.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land} from './land.ts'
import {clamp, f32, forRange, isFiniteNumber, larger, lerp, smaller, wrap} from './math.ts'
import {Way} from './solid.ts'
import {Quat, Vec} from './vector.ts'
import {HZ} from './wire.ts'

// 128 confirmed 60 Hz poses cover over two seconds of history.
const RING = 128
const BONES = 20
const SOLIDS = 8
// Maximum seconds to coast on a dry buffer before holding for catch-up.
const MAX_COAST = 0.25
// Seconds of steady coast before gently decelerating during an unbuffered gap.
const COAST_HOLD = 0.1
// Maximum extra correction per frame above actor speed when bleeding out dry-coast residual.
const MAX_BLEED = 0.014
// Downward acceleration while airborne (matches body.ts).
const GRAVITY = 17
// Known peak speeds of root-motion moves whose displacement is not in velocity.
const MOVE_SPEED = {dash: 21, hook: HOOK_SPEED} as const

class Snapshot {
	tick = -Infinity
	x = 0
	y = 0
	z = 0
	alt = 0
	ride = 0
	// The slope his cloth and ribbons lie on.
	ground = 0
	slopeX = 0
	slopeZ = 0
	rise = 0
	vx = 0
	vy = 0
	vz = 0
	yaw = 0
	time = 0
	returned = -Infinity
	ink = 0
	hp = 100
	full = 100
	life = 1
	immune = 0
	slack = 0
	gust = 0
	fast = 0
	begun = 0
	held = 0
	helper = -1
	down = false
	dead = false
	actName = ''
	actDir = 0
	actT = 0
	actHeld = 0
	actLet = false
	actRate = 1
	actLevel = 0
	hookTip = 0
	hookPulls = false
	hookTowed = false
	hookWho = -1
	readonly hookAt = new Vec()
	readonly bones = new Float32Array(BONES * 7)
	readonly solids = new Float32Array(SOLIDS * 7)

	get moving() {
		return exactHypot(this.vx, this.vz) > 0.15
	}

	capture(tick: number, fighter: Fighter, view: ActorView, friend: Option.Option<Friend>, mark: Mark) {
		this.tick = tick
		this.x = fighter.place.x
		this.y = fighter.place.y
		this.z = fighter.place.z
		this.alt = fighter.alt
		this.ride = fighter.ground.ride
		this.ground = fighter.rig.ground
		this.slopeX = fighter.rig.slope.x
		this.slopeZ = fighter.rig.slope.z
		this.rise = fighter.ground.rise
		this.vx = view.vx
		this.vy = fighter.vy
		this.vz = view.vz
		this.yaw = fighter.yaw
		this.time = fighter.time
		this.returned = fighter.ground.returned
		this.ink = fighter.ink
		this.hp = view.hp
		this.full = view.full
		this.life = mark.on ? mark.life : view.hp / larger(1, view.full)
		this.down = mark.on ? mark.down : view.down
		this.dead = this.down
		this.immune = mark.on ? mark.immune : view.immune
		const help = mark.on ? mark : Option.getOrElse(friend, Function.constant(mark))
		this.held = help.held
		this.helper = help.helper
		this.slack = fighter.slack
		this.gust = fighter.gust
		this.fast = fighter.fast
		this.begun = fighter.begun
		this.actName = fighter.act.name
		this.actDir = fighter.act.dir
		this.actT = fighter.act.t
		this.actHeld = fighter.act.held
		this.actLet = fighter.act.let
		this.actRate = fighter.act.rate
		this.actLevel = fighter.act.level
		this.hookTip = fighter.hook.tip
		this.hookPulls = fighter.hook.pulls
		this.hookTowed = fighter.hook.towed
		this.hookWho = fighter.hook.who
		this.hookAt.set(fighter.hook.at)
		forRange(0, BONES, i => {
			const bone = fighter.rig.bones[i]
			if (Predicate.isUndefined(bone)) return
			const base = i * 7
			this.bones[base] = bone.at.x
			this.bones[Number.increment(base)] = bone.at.y
			this.bones[base + 2] = bone.at.z
			this.bones[base + 3] = bone.turn.x
			this.bones[base + 4] = bone.turn.y
			this.bones[base + 5] = bone.turn.z
			this.bones[base + 6] = bone.turn.w
		})
		forRange(0, SOLIDS, i => {
			const solid = fighter.rig.solids[i]
			if (Predicate.isUndefined(solid)) return
			const base = i * 7
			this.solids[base] = solid.a.x
			this.solids[Number.increment(base)] = solid.a.y
			this.solids[base + 2] = solid.a.z
			this.solids[base + 3] = solid.b.x
			this.solids[base + 4] = solid.b.y
			this.solids[base + 5] = solid.b.z
			this.solids[base + 6] = solid.radius
		})
	}
}

const qa = new Quat()
const qb = new Quat()
const probe = new Way()

function rulesSpeed(body: Fighter, options: {readonly towed: boolean}) {
	const horiz = exactHypot(body.velocity.x, body.velocity.z)
	const climb = body.alt <= 0 && Math.abs(body.ground.ride) >= 0.44 ? 0.4 + 1.3 * horiz : 0
	const vy = larger(Math.abs(body.vy + body.ground.rise), climb)
	const v = exactHypot(body.velocity.x, vy, body.velocity.z)
	if (body.act.flies || options.towed) return larger(v, MOVE_SPEED.hook)
	if (body.act.def.dash) return larger(v, MOVE_SPEED.dash)
	return v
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
	held = 0
	helper = -1
	ink = 0
	life = 1
	on = false
	readonly steps = new DrawnSteps()

	private towed = false
	private readonly ring: readonly Snapshot[] = Array.makeBy(RING, () => new Snapshot())
	private count = 0
	private head = -1
	private lastTick = -Infinity
	private lastReturned = -Infinity
	private lastGust = 0
	private puffedTick = -Infinity
	private readonly err = new Vec()
	private coastSec = 0
	private coastX = 0
	private coastY = 0
	private coastAlt = 0
	private coastVy = 0
	private coastZ = 0
	private coastTime = 0
	private ownTick = -Infinity

	constructor(slot: number, land: Land) {
		this.body = new Fighter(
			{chronicle: new Chronicle(), kind: HERO_KIND, land, other: Function.constant(Option.none()), slot},
			{seed: slot * 3.1 + 0.1, x: 0, y: 0, yaw: 0, z: 0}
		)
	}

	hide() {
		this.on = false
		this.count = 0
		this.head = -1
		this.lastTick = -Infinity
		this.lastReturned = -Infinity
		this.lastGust = 0
		this.puffedTick = -Infinity
		this.steps.reset()
		this.coastSec = 0
		this.err.put(0, 0, 0)
		this.ownTick = -Infinity
	}

	get speed() {
		return rulesSpeed(this.body, {towed: this.towed})
	}

	get oldestTick() {
		if (this.count === 0) return -Infinity
		const first = (this.head - Number.decrement(this.count) + RING) % RING
		return this.ring[first]?.tick ?? -Infinity
	}

	get newestTick() {
		return this.count > 0 ? this.lastTick : -Infinity
	}

	record(tick: number, fighter: Fighter, view: ActorView, friend: Option.Option<Friend>, mark: Mark) {
		const returnedChanged = fighter.ground.returned !== this.lastReturned
		if (this.count > 0 && tick <= this.lastTick && !returnedChanged) return
		if (this.count > 0 && !returnedChanged && tick - this.lastTick < 2) return
		this.head = Number.increment(this.head) % RING
		this.count = smaller(RING, Number.increment(this.count))
		this.lastTick = tick
		this.lastReturned = fighter.ground.returned
		const snap = this.ring[this.head]
		if (Predicate.isUndefined(snap)) return
		snap.capture(tick, fighter, view, friend, mark)
		// Confirmed fighters never have Drapes clear gust; fire a puff only when gust newly rises.
		if (fighter.gust <= this.lastGust) snap.gust = 0
		this.lastGust = fighter.gust
	}

	sample(globalTick: number, dt: number, land: Land) {
		if (this.count === 0) {
			this.on = false
			return
		}
		this.on = true
		const latest = this.slotAt(this.head)
		if (Predicate.isUndefined(latest)) return
		this.body.clock = globalTick / HZ
		const target = this.convergeTick(globalTick, dt)
		if (target > latest.tick) {
			this.coast(latest, target, dt, land)
			return
		}
		Option.map(this.coastSec > 0 ? this.exitCoast(globalTick, latest, dt, land) : Option.some(target), tick => {
			if (this.ownTick === -Infinity) this.ownTick = tick
			this.applyRaw(tick)
			this.bleedResidual(dt)
			this.finishFrame(dt)
		})
	}

	private convergeTick(globalTick: number, dt: number) {
		if (this.coastSec > 0 || this.ownTick === -Infinity) return globalTick
		const diff = globalTick - this.ownTick
		if (Math.abs(diff) <= 0.05) {
			this.ownTick = globalTick
			return globalTick
		}
		const safeCatch = clamp(1 + 0.012 / larger(0.05, this.speed * dt), 1, 1.85)
		const rate = diff > 0 ? smaller(safeCatch, 1 + diff * 0.04) : larger(0.85, 1 + diff * 0.04)
		const next = this.ownTick + dt * HZ * rate
		this.ownTick = diff > 0 ? smaller(globalTick, next) : larger(globalTick, next)
		return this.ownTick
	}

	private exitCoast(globalTick: number, latest: Snapshot, dt: number, land: Land) {
		const matched = this.matchCoast(globalTick, latest.tick)
		const nextTick = matched + dt * HZ
		// Wait for forward progress before correcting a moving friend. A still
		// one always matches the newest pose, so waiting would freeze it.
		if (nextTick > latest.tick && latest.moving) {
			this.coast(latest, nextTick, dt, land)
			return Option.none<number>()
		}
		this.applyRaw(matched)
		this.err.put(
			this.coastX - this.body.place.x,
			this.coastY + this.coastAlt - (this.body.place.y + this.body.alt + this.body.ground.ride),
			this.coastZ - this.body.place.z
		)
		this.ownTick = smaller(nextTick, latest.tick)
		this.coastSec = 0
		return Option.some(this.ownTick)
	}

	private slotAt(index: number) {
		return this.ring[(index + RING) % RING]
	}

	private matchCoast(fromTick: number, toTick: number) {
		const best = {dist: Infinity, tick: fromTick}
		const earliest = larger(this.oldestTick, fromTick - 36)
		forRange(0, this.count, i => {
			const snap = this.slotAt(this.head - i)
			if (Predicate.isUndefined(snap) || snap.tick < earliest || snap.tick > toTick) return
			if (snap.returned !== this.steps.returned) return
			const d = exactHypot(snap.x - this.coastX, snap.z - this.coastZ)
			if (d < best.dist) {
				best.dist = d
				best.tick = snap.tick
			}
		})
		return best.tick
	}

	private coast(latest: Snapshot, playTick: number, dt: number, land: Land) {
		const isFirst = this.coastSec === 0
		if (isFirst) this.beginCoast(latest)
		const prevSec = this.coastSec
		const addDt = isFirst ? smaller(dt, larger(0, (playTick - latest.tick) / HZ)) : dt
		this.coastSec = smaller(MAX_COAST, this.coastSec + addDt)
		const stepDt = this.coastSec - prevSec
		if (stepDt > 0) this.advanceCoast(latest, stepDt, land)
		this.finishFrame(dt)
	}

	private beginCoast(latest: Snapshot) {
		this.applySnapshot(latest)
		this.shiftBody(this.err.x, this.err.y, this.err.z)
		this.err.put(0, 0, 0)
		this.coastX = this.body.place.x
		this.coastY = this.body.place.y + this.body.ground.ride
		this.coastAlt = this.body.alt
		this.coastVy = this.body.vy
		this.coastZ = this.body.place.z
		this.coastTime = latest.time
	}

	private advanceCoast(latest: Snapshot, stepDt: number, land: Land) {
		const decay = this.coastSec <= COAST_HOLD ? 1 : exactExp(-(this.coastSec - COAST_HOLD) / 0.16)
		const move = this.coastStepHorizontal(latest, decay * stepDt, land)
		const nextX = this.coastX + move.dx
		const nextZ = this.coastZ + move.dz
		const floorY = land.floor(nextX, nextZ, this.coastY)
		const stepY =
			isFiniteNumber(floorY) && Math.abs(floorY - this.coastY) < 0.8
				? clamp(floorY - this.coastY, -4 * stepDt, 4 * stepDt)
				: 0
		const nextY = this.coastY + stepY
		const prevTotalY = this.coastY + this.coastAlt
		if (this.coastAlt > 0 || this.coastVy > 0) {
			this.coastVy -= GRAVITY * stepDt
			this.coastAlt = larger(0, this.coastAlt + this.coastVy * stepDt)
			if (this.coastAlt === 0) this.coastVy = 0
		}
		const dy = nextY + this.coastAlt - prevTotalY
		this.body.ground.rise = stepY / stepDt
		this.coastX = nextX
		this.coastY = nextY
		this.coastZ = nextZ
		this.coastTime += stepDt * decay
		this.shiftBody(move.dx, dy, move.dz)
		this.body.alt = this.coastAlt
		this.body.vy = this.coastVy
		this.body.time = this.coastTime
	}

	private coastStepHorizontal(latest: Snapshot, scale: number, land: Land) {
		if (!latest.moving) return {dx: 0, dz: 0}
		const tryX = this.coastX + latest.vx * scale
		const tryZ = this.coastZ + latest.vz * scale
		return Array.some(
			land.near(tryX, tryZ, BODY_RADIUS + 0.15),
			solid =>
				solid.y1 > this.coastY + this.coastAlt &&
				solid.y0 <= this.coastY + this.coastAlt + 2 &&
				solid.away(tryX, tryZ, probe).d < BODY_RADIUS
		)
			? {dx: 0, dz: 0}
			: {dx: tryX - this.coastX, dz: tryZ - this.coastZ}
	}

	private applyRaw(playTick: number) {
		const newest = this.slotAt(this.head)
		if (Predicate.isUndefined(newest)) return
		if (this.count === 1 || playTick >= newest.tick) {
			this.applySnapshot(newest)
			return
		}
		const found = {done: false, hi: newest, lo: newest}
		forRange(0, this.count, i => {
			if (found.done) return
			const snap = this.slotAt(this.head - i)
			if (Predicate.isUndefined(snap)) {
				found.done = true
				return
			}
			if (snap.tick <= playTick) {
				found.lo = snap
				found.done = true
				return
			}
			found.hi = snap
			found.lo = snap
		})
		if (found.lo === found.hi || found.lo.returned !== found.hi.returned || found.hi.tick <= found.lo.tick) {
			this.applySnapshot(found.hi)
			return
		}
		this.applyInterpolated(found.lo, found.hi, clamp((playTick - found.lo.tick) / (found.hi.tick - found.lo.tick)))
	}

	private applySnapshot(s: Snapshot) {
		this.applyInterpolated(s, s, 1)
	}

	private applyInterpolated(a: Snapshot, b: Snapshot, u: number) {
		this.body.place.put(lerp(a.x, b.x, u), lerp(a.y, b.y, u), lerp(a.z, b.z, u))
		this.body.alt = lerp(a.alt, b.alt, u)
		this.body.ground.ride = lerp(a.ride, b.ride, u)
		this.body.rig.ground = lerp(a.ground, b.ground, u)
		this.body.rig.slope.x = lerp(a.slopeX, b.slopeX, u)
		this.body.rig.slope.z = lerp(a.slopeZ, b.slopeZ, u)
		this.body.rig.slope.atX = this.body.place.x
		this.body.rig.slope.atZ = this.body.place.z
		this.body.ground.rise = lerp(a.rise, b.rise, u)
		this.body.ground.returned = b.returned
		this.body.velocity.put(lerp(a.vx, b.vx, u), 0, lerp(a.vz, b.vz, u))
		this.body.vy = lerp(a.vy, b.vy, u)
		this.body.yaw = a.yaw + wrap(b.yaw - a.yaw) * u
		this.body.time = lerp(a.time, b.time, u)
		this.body.ink = lerp(a.ink, b.ink, u)
		this.body.hp = lerp(a.hp, b.hp, u)
		this.body.full = b.full
		const isDown = u >= 0.5 ? b.down : a.down
		this.body.dead = isDown
		this.body.immune = u >= 0.5 ? b.immune : a.immune
		this.body.slack = lerp(a.slack, b.slack, u)
		this.body.fast = lerp(a.fast, b.fast, u)
		const chosen = u >= 0.5 ? b : a
		this.body.begun = chosen.begun
		if (chosen.gust > 0 && chosen.tick > this.puffedTick) {
			this.body.gust = chosen.gust
			this.puffedTick = chosen.tick
		}
		this.copyAct(chosen)
		this.body.hook.tip = lerp(a.hookTip, b.hookTip, u)
		this.body.hook.pulls = chosen.hookPulls
		this.body.hook.who = chosen.hookWho
		this.body.hook.at.between(a.hookAt, b.hookAt, u)
		this.towed = a.hookTowed || b.hookTowed
		this.ink = this.body.ink
		this.life = lerp(a.life, b.life, u)
		this.down = isDown
		this.held = chosen.held
		this.helper = chosen.helper
		forRange(0, BONES, i => {
			const bone = this.body.rig.bones[i]
			if (Predicate.isUndefined(bone)) return
			const base = i * 7
			bone.at.put(
				lerp(f32(a.bones, base), f32(b.bones, base), u),
				lerp(f32(a.bones, Number.increment(base)), f32(b.bones, Number.increment(base)), u),
				lerp(f32(a.bones, base + 2), f32(b.bones, base + 2), u)
			)
			qa.put(f32(a.bones, base + 3), f32(a.bones, base + 4), f32(a.bones, base + 5), f32(a.bones, base + 6))
			qb.put(f32(b.bones, base + 3), f32(b.bones, base + 4), f32(b.bones, base + 5), f32(b.bones, base + 6))
			bone.turn.blend(qa, qb, u)
		})
		forRange(0, SOLIDS, i => {
			const solid = this.body.rig.solids[i]
			if (Predicate.isUndefined(solid)) return
			const base = i * 7
			solid.a.put(
				lerp(f32(a.solids, base), f32(b.solids, base), u),
				lerp(f32(a.solids, Number.increment(base)), f32(b.solids, Number.increment(base)), u),
				lerp(f32(a.solids, base + 2), f32(b.solids, base + 2), u)
			)
			solid.b.put(
				lerp(f32(a.solids, base + 3), f32(b.solids, base + 3), u),
				lerp(f32(a.solids, base + 4), f32(b.solids, base + 4), u),
				lerp(f32(a.solids, base + 5), f32(b.solids, base + 5), u)
			)
		})
	}

	private copyAct(s: Snapshot) {
		if (this.body.act.name !== s.actName) {
			this.body.act = new Act(s.actName, this.body.kind.motions[s.actName])
		}
		this.body.act.dir = s.actDir
		this.body.act.t = s.actT
		this.body.act.held = s.actHeld
		this.body.act.let = s.actLet
		this.body.act.rate = s.actRate
		this.body.act.level = s.actLevel
	}

	private bleedResidual(dt: number) {
		const mag = this.err.length()
		if (mag < 1e-4) {
			this.err.put(0, 0, 0)
			return
		}
		// Never jump on respawn or huge teleport.
		if (this.body.ground.returned !== this.steps.returned || mag > 6) {
			this.err.put(0, 0, 0)
			return
		}
		const maxStep = smaller(MAX_BLEED, larger(0.005, this.speed * dt * 0.45))
		const keep = (mag - smaller(mag, maxStep)) / mag
		this.err.scale(keep)
		this.shiftBody(this.err.x, this.err.y, this.err.z)
	}

	private shiftBody(dx: number, dy: number, dz: number) {
		if (dx === 0 && dy === 0 && dz === 0) return
		this.body.place.put(this.body.place.x + dx, this.body.place.y + dy, this.body.place.z + dz)
		this.body.rig.ground += dy
		this.body.rig.slope.atX += dx
		this.body.rig.slope.atZ += dz
		forRange(0, BONES, i => {
			const bone = this.body.rig.bones[i]
			if (Predicate.isNotUndefined(bone)) bone.at.put(bone.at.x + dx, bone.at.y + dy, bone.at.z + dz)
		})
		forRange(0, SOLIDS, i => {
			const solid = this.body.rig.solids[i]
			if (Predicate.isUndefined(solid)) return
			solid.a.put(solid.a.x + dx, solid.a.y + dy, solid.a.z + dz)
			solid.b.put(solid.b.x + dx, solid.b.y + dy, solid.b.z + dz)
		})
	}

	private finishFrame(dt: number) {
		this.body.sampleEnv()
		const y = this.body.place.y + this.body.alt + this.body.ground.ride
		this.at.put(this.body.place.x, y, this.body.place.z)
		const speed = rulesSpeed(this.body, {towed: this.towed})
		this.steps.sample(this.at, speed, this.body.ground.returned, dt)
	}
}

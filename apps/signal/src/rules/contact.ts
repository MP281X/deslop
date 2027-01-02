// How a body comes out of what it touches, and what it leans on for that.
import {Array, Option, pipe} from 'effect'

import {Bounds, MARGIN} from './bounds.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Foot} from './foot.ts'
import {BODY_RADIUS} from './land.ts'
import {clamp, larger, smaller, THRICE} from './math.ts'
import type {Flat} from './math.ts'
import {Part} from './skeleton.ts'
import type {Solid} from './solid.ts'
import {Lean, MOST, Steering} from './steering.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {TENTHS} from './walls.ts'

// Metres a step the body gives way to what its limbs touch.
const GIVE = 0.01
// Metres a step he slides off what he was past before: a little over four a second.
const EASE = 0.036
const HALVES = [0, 0.5, 1] as const
// Where he looks for a place to stand: ever further off, all round.
const AROUND = pipe(
	TENTHS,
	Array.take(22),
	Array.flatMap(d =>
		Array.makeBy(16, index => {
			const ahead = {x: exactSin((index * Math.PI) / 8), z: exactCos((index * Math.PI) / 8)}
			return {ahead, d, x: ahead.x * d, z: ahead.z * d} satisfies Step
		})
	)
)

type Step = Flat & {readonly ahead: Flat; readonly d: number}

// Which limbs a round of coming out looks at: ever more of them.
function stageOf(nth: number) {
	if (nth > 10) return 2
	return nth > 2 ? 1 : 0
}

export class Contact extends Steering {
	// How often it was moved out of something, and for which of these it was last measured and last found clear.
	moves = 0
	private measured = -1
	private calm = -1
	private readonly box = new Bounds()
	bumped = -1
	dt = 0.008
	gave = 0
	// How far he may still be pushed in this step, and where it began.
	slack = 0
	private readonly start = new Vec()
	// The last place that was wide enough, and how long he has been kept from getting back to one.
	good = false
	readonly goodAt = new Vec()
	pent = 0
	// Which of eight ways he has pushed in vain since he last got anywhere, how long he does now, where that was, and
	// where he had stood well before: from there a way does lead on.
	tried = 0
	vain = 0
	readonly triedAt = new Vec()
	readonly left = new Vec()
	readonly moved = new Vec()
	private readonly push = {deep: 0, down: 0, x: 0, z: 0}
	private readonly sole = new Part(0.02)
	private readonly span = new Vec()

	forget() {
		this.pent = 0
		this.tried = 0
		this.good = false
	}

	// Wide enough, whatever it looks like from here.
	trust(place: Vec) {
		this.good = true
		this.goodAt.set(place)
	}

	// Walls stop only the part of the way that goes into them.
	block(dt: number) {
		this.dt = dt
		this.slack = EASE
		this.start.set(this.body.place).add(this.body.velocity, -dt)
		this.touches = []
		// On the rope and flung from it he leans on nothing he does not touch right now: he would hang on a wall he is over.
		if (this.body.alt > 0 && this.isFlung) this.leans = []
		this.look()
		for (const nth of THRICE) {
			for (const solid of this.beside) this.stop(solid, nth)
		}
		this.leanOn(dt)
		this.stay(dt)
	}

	private stop(solid: Solid, nth: number) {
		if (this.clearOf(solid, this.body.alt)) return
		const way = solid.away(this.body.place.x, this.body.place.z, this.out)
		if (way.d >= BODY_RADIUS + 0.015) return
		if (way.d < BODY_RADIUS && !this.ducks(solid)) this.ease(way.x, way.z, BODY_RADIUS - way.d)
		this.bang(way.x, way.z)
		this.halt(way.x, way.z)
		if (nth === 0) this.lean(way.x, way.z)
	}

	// What he ran into this step is taken back at once. The rest, once his feet or his head come level with something he
	// was past before, he slides off.
	private ease(x: number, z: number, deep: number) {
		const own = larger(0, -(this.body.velocity.x * x + this.body.velocity.z * z) * this.dt)
		const by = smaller(deep, own + this.slack)
		this.slack -= larger(0, by - own)
		this.body.place.x += x * by
		this.body.place.z += z * by
	}

	// The ground leads him up under a rock: there he stops, and is not thrown out from under it.
	private ducks(solid: Solid) {
		if (this.body.alt > 0 || solid.y0 < this.body.place.y + 1.5) return false
		const rail: Vec = this.body.ground.rail
		const steep = exactHypot(rail.x, rail.z)
		const up = (this.body.velocity.x * rail.x + this.body.velocity.z * rail.z) / (steep === 0 ? 1 : steep)
		if (up <= 0) return true
		this.body.place.x -= (rail.x / steep) * up * this.dt
		this.body.place.z -= (rail.z / steep) * up * this.dt
		this.halt(-rail.x / steep, -rail.z / steep)
		return true
	}

	private bang(x: number, z: number) {
		const speed = this.body.velocity.x * x + this.body.velocity.z * z
		if (speed >= -5) return
		if (this.body.time - this.bumped > 0.3) {
			this.span.put(this.body.place.x - x * BODY_RADIUS, 1.1 * this.body.k, this.body.place.z - z * BODY_RADIUS)
			this.body.bump(this.span, this.place.put(x, 0, z), -speed / 8)
		}
		this.bumped = this.body.time
	}

	// He loses the speed at which he goes into it.
	halt(x: number, z: number) {
		const speed = this.body.velocity.x * x + this.body.velocity.z * z
		if (speed >= 0) return
		this.body.velocity.x -= x * speed
		this.body.velocity.z -= z * speed
	}

	// Where trunk or head touched something, the body keeps that much further away for a while: it leans on it and stands
	// still.
	private leanOn(dt: number) {
		if (this.body.leaps === 1 && this.body.alt > 0) this.leans = []
		this.gave = 0
		this.moved.put(0, 0, 0)
		if (Array.isReadonlyArrayEmpty(this.leans)) return
		this.leans = Array.reverse(Array.filter(Array.reverse(this.leans), lean => this.holds(lean, dt)))
	}

	private holds(lean: Lean, dt: number) {
		const at: Vec = this.body.place
		const d = at.x * lean.x + at.z * lean.z
		lean.age(dt, {leaves: this.body.want.x * lean.x + this.body.want.z * lean.z > -0.05})
		if (d > lean.at + 0.3 || lean.t > 2) return false
		if (Math.abs((at.x - lean.atX) * lean.z - (at.z - lean.atZ) * lean.x) > 0.2) return false
		if (d > lean.at + 0.03) return true
		const by = clamp(lean.at - d, 0, GIVE - this.gave)
		this.gave += by
		at.x += lean.x * by
		at.z += lean.z * by
		if (d < lean.at + 0.004) this.halt(lean.x, lean.z)
		this.touches = [...this.touches, lean]
		return true
	}

	// A gap too narrow for a body is not entered: back to the last place that was wide enough. Falling towards one, it
	// comes down beside it.
	private stay(dt: number) {
		if (!this.good) this.trust(this.body.place)
		this.tryOn(dt)
		if (this.fits()) return
		const at: Vec = this.body.place
		// Where there was room is no place to go back to once it is metres behind him.
		if (
			exactHypot(this.goodAt.x - at.x, this.goodAt.z - at.z) > 2.5 ||
			!this.roomy(this.goodAt.x, this.goodAt.z, larger(0, this.goodAt.y - at.y))
		) {
			this.seek()
		}
		if (!this.escapes(dt)) this.comeBack()
	}

	private get goesOn() {
		if (this.body.kind.foe || this.body.alt > 0 || this.body.act.on) return false
		return exactHypot(this.body.want.x, this.body.want.z) > 0.5
	}

	// In vain is less than a fifth of what he asks for, and counts before he looks for a way round it.
	private tryOn(dt: number) {
		const at: Vec = this.body.place
		const want: Vec = this.body.want
		const gone = exactHypot(at.x - this.triedAt.x, at.z - this.triedAt.z)
		// The floor of a hole is nowhere yet, however wide it is.
		if (gone > 12 || (gone > 2 && at.y > this.left.y - 2)) {
			this.triedAt.set(at)
			this.left.set(this.body.ground.safe)
			this.tried = 0
		}
		const held = exactHypot(this.body.velocity.x, this.body.velocity.z) < exactHypot(want.x, want.z) / 5
		this.vain = this.goesOn && held ? this.vain + dt : 0
		if (this.vain <= 0.12) return
		const way = 2 ** (Math.floor((exactAtan2(want.x, want.z) * 4) / Math.PI + 4.5) % 8)
		if (Math.floor(this.tried / way) % 2 === 0) this.tried += way
	}

	private get isFlung() {
		return this.body.hook.swings || this.body.released
	}

	private fits() {
		const at: Vec = this.body.place
		if (!this.roomy(at.x, at.z, this.body.alt)) return false
		if (this.body.alt > 0 && !this.roomy(at.x, at.z, 0)) {
			// Flung high over it he is past it before he comes down: what is narrow down there stops nobody up here.
			if (this.body.alt > 1.2 && this.isFlung) return true
			return this.body.vy > 0 || this.clearsDrop()
		}
		this.goodAt.set(at)
		this.pent = 0
		return true
	}

	// Just off a drop, the ledge still overlaps his heels. Don't pull him
	// back into it if there's room to land one body radius ahead.
	private clearsDrop() {
		const at: Vec = this.body.place
		const speed = exactHypot(this.body.velocity.x, this.body.velocity.z)
		if (this.goodAt.y <= at.y + this.body.feel.ground.step || speed <= 0.5) return false
		const ahead = BODY_RADIUS / speed
		return this.roomy(at.x + this.body.velocity.x * ahead, at.z + this.body.velocity.z * ahead, 0)
	}

	private seek() {
		const at: Vec = this.body.place
		this.goodAt.y = at.y
		pipe(
			AROUND,
			Array.findFirst(spot => this.roomy(at.x + spot.x, at.z + spot.z, 0, -0.06)),
			Option.map(spot => this.goodAt.put(at.x + spot.x, at.y, at.z + spot.z))
		)
	}

	private comeBack() {
		const x = this.body.place.x - this.goodAt.x
		const z = this.body.place.z - this.goodAt.z
		const length = exactHypot(x, z)
		if (length < 0.001) return
		// What this step brought him further into it, and a little more.
		const own = ((this.body.place.x - this.start.x) * x + (this.body.place.z - this.start.z) * z) / length
		const by = this.body.alt > 0 ? this.slack : GIVE + larger(0, own)
		const share = smaller(1, by / length)
		this.body.place.x -= x * share
		this.body.place.z -= z * share
		const speed = (this.body.velocity.x * x + this.body.velocity.z * z) / length
		if (speed <= 0) return
		this.body.velocity.x -= (x / length) * speed
		this.body.velocity.z -= (z / length) * speed
		if (this.body.alt <= 0) this.lean(-x / length, -z / length)
	}

	// Fallen between opposing walls with neither space to retreat nor a way over, or where no way leads on.
	get trapped() {
		return (this.pent > 0.6 || this.penned) && this.body.alt <= 0 && !this.body.act.on
	}

	get penned() {
		return this.tried === 255
	}

	// Even a few millimetres of retreat can cancel the entire next step: after a while he leaps out of it.
	private escapes(dt: number) {
		if (!this.goesOn) return false
		this.pent += dt
		return this.pent > 0.3 && this.pent - dt <= 0.3 && (this.leapsOver(0.9) || this.leapsOver(0.5))
	}

	private leapsOver(up: number) {
		if (!Array.some(AROUND, spot => spot.d >= 0.3 && this.landsOn(spot, up))) return false
		this.pent = 0
		this.body.alt = 0.001
		this.body.vy = Math.sqrt(2 * this.body.feel.fall.gravity * (up + 0.05))
		this.body.velocity.put(0, 0, 0)
		this.body.start('leap')
		this.body.tell('jump', this.body.place, 1)
		return true
	}

	private landsOn(spot: Step, up: number) {
		const at: Vec = this.body.place
		const x = at.x + spot.x
		const z = at.z + spot.z
		const h = this.body.ground.height(x, z, at.y + up) - at.y
		if (h <= -0.7 || h >= up - 0.05) return false
		const ahead = this.body.ground.height(x + spot.ahead.x * 0.2, z + spot.ahead.z * 0.2, at.y + up)
		if (Math.abs(ahead - at.y - h) >= 0.12 || !this.roomy(x, z, h) || !this.roomy(x, z, up)) return false
		if (!this.roomy((x + at.x) / 2, (z + at.z) / 2, up)) return false
		this.goodAt.put(x, at.y + h, z)
		return true
	}

	// Two that face each other and leave no room between them meet in the middle.
	private leanAgain(lean: Lean, by: number) {
		const at: Vec = this.body.place
		lean.again(at, by)
		for (const other of this.leans) {
			const lacks = lean.at + other.at + (other.x + lean.x) * -at.x + (other.z + lean.z) * -at.z
			if (lacks > 0 && other.x * lean.x + other.z * lean.z < -0.6) {
				lean.give(lacks / 2)
				other.give(lacks / 2)
			}
		}
	}

	// Moved out of something in the same step.
	private brace(x: number, z: number, deep: number) {
		const by = exactHypot(x, z)
		if (by < 1e-6) return
		const at: Vec = this.body.place
		const nx = x / by
		const nz = z / by
		if (!Array.some(this.leans, lean => lean.faces(nx, nz)) && this.leans.length < MOST) {
			this.leans = [...this.leans, new Lean(nx, nz, at.x * nx + at.z * nz + by)]
		}
		pipe(
			this.leans,
			Array.findFirst(lean => lean.faces(nx, nz)),
			Option.map(lean => this.leanAgain(lean, by))
		)
		// Slowly, but never deeper than a finger: past that it comes out as fast as it went in. What counts is how far it is
		// moved in all, not the way there.
		const along = this.moved.x * nx + this.moved.z * nz
		const top = this.slack + exactHypot(this.body.velocity.x, this.body.velocity.z) * this.dt
		const room = along * along - this.moved.x * this.moved.x - this.moved.z * this.moved.z + top * top
		const far = larger(0, Math.sqrt(larger(0, room)) - along)
		const slow = (this.body.act.def.lying ? 0.04 : GIVE) - this.gave
		const fast = smaller(far, by * (1 - 0.012 / larger(deep, 0.012)))
		const step = smaller(by, larger(0, larger(slow, fast)))
		// Shoulders may yield to a wall but never force the centre into a narrower gap.
		if (!this.roomy(at.x + nx * step, at.z + nz * step, this.body.alt) && this.roomy(at.x, at.z, this.body.alt)) return
		this.gave += step
		this.moved.x += nx * step
		this.moved.z += nz * step
		this.body.shove(x, z, step / by)
	}

	// How deep the parts stand in a solid, and the shortest way out. A roof presses the trunk of who jumps down: `trunk` is
	// how many of the parts that are.
	private deepest(solid: Solid, parts: readonly Part[], trunk: number) {
		this.push.deep = 0.001
		const nth = {at: 0}
		for (const part of parts) {
			for (const share of HALVES) this.sink(solid, part, share, {trunk: nth.at < trunk})
			nth.at += 1
		}
		return this.push.deep > 0.001
	}

	private sink(solid: Solid, part: Part, share: number, options: {readonly trunk: boolean}) {
		this.span.between(part.a, part.b, share)
		solid.gap(this.span.x, this.span.y, this.span.z, this.out)
		const deep = part.radius * 0.95 - this.out.d
		if (deep <= this.push.deep) return
		if (this.body.alt > 0 && options.trunk && this.out.y < -0.6) {
			this.push.down = deep
			this.push.deep = deep
			return
		}
		this.push.down = 0
		const length = this.leads() ? exactHypot(this.out.x, this.out.z) : this.pastHim(solid, part.radius * 0.95)
		if (this.out.d > 9) return
		this.push.deep = deep
		this.push.x = (this.out.x / length) * deep
		this.push.z = (this.out.z / length) * deep
	}

	// The shortest way out is one along the floor, and comes out on the side he stands on.
	private leads() {
		const x = this.body.place.x - this.span.x + this.out.x * this.out.d
		const z = this.body.place.z - this.span.z + this.out.z * this.out.d
		return this.out.d >= 0 && exactHypot(this.out.x, this.out.z) >= 0.3 && x * this.out.x + z * this.out.z >= 0
	}

	// Otherwise it goes out by that side, all of the way there.
	private pastHim(solid: Solid, radius: number) {
		const deep = radius - this.out.d
		solid.exit(this.span.x, this.span.z, this.body.place, this.out)
		return this.out.d < 0 ? deep / (radius - this.out.d) : 1
	}

	// Something moved it: what is known of where it stands is old.
	stir() {
		this.moves += 1
	}

	get outline() {
		if (this.measured !== this.moves) this.measure({arms: false})
		return this.box
	}

	private measure(options: {readonly arms: boolean}) {
		this.measured = this.moves
		this.box.start()
		for (const part of this.body.rig.solids) this.box.add(part, part.radius + MARGIN)
		if (options.arms) for (const part of this.body.rig.armHurts) this.box.add(part, 0.2)
	}

	// Head, trunk and legs out of what stands there. Thrown or lying, the arms are in the way too. Nobody looks again
	// where he was clear and has not been moved since. Afterwards his solid parts are where he is.
	clean(nth: number) {
		if (nth === 0) this.stir()
		const stage = stageOf(nth)
		if (this.calm === 3 * this.moves + stage) return false
		const arms = this.body.act.def.lying || this.body.act.def.grip > 0 || this.body.hook.stretches
		if (nth === 0) this.body.rig.solid()
		if (arms) this.body.rig.hurt()
		this.measure({arms})
		if (!this.cleanAll(stage, {arms})) {
			this.calm = 3 * this.moves + stage
			return false
		}
		if (arms) this.body.rig.solid()
		this.stir()
		return true
	}

	private cleanAll(stage: number, options: {readonly arms: boolean}) {
		return Array.reduce(
			this.close,
			false,
			(any, solid) => (!this.box.apart(solid) && this.cleanOff(solid, stage, options)) || any
		)
	}

	private cleanOff(solid: Solid, stage: number, options: {readonly arms: boolean}) {
		if (this.over(solid, this.body.alt)) return false
		const trunk = !this.leapsOnto(solid) && this.cleanTrunk(solid, stage)
		const arms = options.arms && this.cleanArms(solid)
		const legs = stage < 2 && this.cleanLegs(solid, stage)
		return trunk || arms || legs
	}

	private leapsOnto(solid: Solid) {
		if (this.body.leaps !== 1 || this.body.alt <= 0) return false
		return solid.y1 <= smaller(this.body.place.y + this.body.alt + 1.3, this.body.ledge + 0.15)
	}

	private cleanTrunk(solid: Solid, stage: number) {
		const parts = [this.body.rig.upper, this.body.rig.core][stage] ?? this.body.rig.solids
		if (!this.deepest(solid, parts, 4)) return false
		if (this.push.down > 0) {
			this.body.duck(this.push.down)
			return true
		}
		const x: number = this.push.x
		const z: number = this.push.z
		this.brace(x, z, stage < 2 && this.deepest(solid, this.body.rig.core, 4) ? this.push.deep : 0)
		return true
	}

	private cleanArms(solid: Solid) {
		const arms = this.deepest(solid, this.body.rig.armHurts, 0)
		if (arms) {
			this.brace(this.push.x, this.push.z, this.push.deep)
			this.body.rig.hurt()
		}
		return Array.reduce(this.body.feet.pair, arms, (any, foot) => {
			this.sole.set(foot.leg.foot.at, foot.leg.toe.at)
			if (!this.deepest(solid, [this.sole], 1)) return any
			this.setBeside(foot, 1)
			return true
		})
	}

	// A lower leg goes round it alone: the foot is set beside it.
	private cleanLegs(solid: Solid, stage: number) {
		return Array.reduce(this.body.feet.pair, false, (any, foot) => {
			const shin = this.cleanLeg(solid, foot, foot.leg.solidShin, 1)
			const thigh = stage > 0 && this.cleanLeg(solid, foot, foot.leg.solidThigh, 1.6)
			return any || shin || thigh
		})
	}

	private cleanLeg(solid: Solid, foot: Foot, part: Part, share: number) {
		if (!this.deepest(solid, [part], 0)) return false
		this.setBeside(foot, share)
		this.body.rig.solid()
		return true
	}

	private setBeside(foot: Foot, share: number) {
		this.span.put(this.push.x * share, 0, this.push.z * share)
		foot.ankle.add(this.span)
		foot.from.add(this.span)
		if (foot.down) {
			foot.ball.add(this.span)
			foot.ball.put(foot.ball.x, this.body.ground.sole(foot), foot.ball.z)
		}
		if (foot.hung) foot.hanging.add(this.span)
		foot.leg.stand(this.body.rig, foot)
	}

	override keep(tape: Tape) {
		tape.keep(this, 'bumped')
		// On a rope nothing stops him, so these are the last step's that did.
		tape.keep(this, 'dt', 'gave', 'moved', 'good', 'pent', 'goodAt', 'slack', 'tried', 'triedAt', 'left', 'vain')
		super.keep(tape)
	}
}

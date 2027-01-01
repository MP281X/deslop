// One living body: it wants, it has speed and balance, its feet hold the ground, the weapon weighs. Nothing here is a
// timeline of the whole; moves only pull at it.
import {Array, Number, Option, Predicate, Record, String} from 'effect'

import {Act} from './act.ts'
import type {StartOptions} from './act.ts'
import {Bearing} from './bearing.ts'
import {Blade} from './blade.ts'
import {SENTINEL, STALKER} from './builds.ts'
import {Contact} from './contact.ts'
import type {EventName} from './events.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {Feet} from './feet.ts'
import type {Foot} from './foot.ts'
import {Ground} from './ground.ts'
import type {Handling} from './handling.ts'
import type {Hook} from './hook.ts'
import {wordOf} from './kinds.ts'
import type {Kind} from './kinds.ts'
import type {Land, SpawnPoint, SurfaceKind} from './land.ts'
import {clamp, ease, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Motion} from './motion.ts'
import {BACK} from './rope.ts'
import {Rig} from './skeleton.ts'
import {Slab} from './slab.ts'
import type {Tape} from './tape.ts'
import {Tear} from './tear.ts'
import {Vec} from './vector.ts'
import {DT} from './wire.ts'

const NOTHING = new Act('')
// Once round itself: up to its speed, and out of it.
function roundSpeed(act: Act) {
	const u = (act.t - act.def.spin.from) / (act.def.spin.to - act.def.spin.from)
	const soft = u < 0.3 ? ease(u / 0.3) : 1
	return (
		(act.def.spin.by / (act.def.spin.to - act.def.spin.from) / 0.7) * (u > 0.7 ? ease((1 - u) / 0.3) : soft) * act.rate
	)
}

// Slow wandering between -1 and 1 that never repeats.
export class Noise {
	private readonly waves: readonly {readonly a: number; readonly b: number; readonly c: number; readonly seed: number}[]

	constructor(from: number) {
		this.waves = Array.makeBy(6, index => {
			const seed = from + (1 + index) * 1.37
			return {a: 0.61 + (seed % 1) * 0.2, b: 0.97 + ((seed * 1.7) % 1) * 0.3, c: 1.73 + ((seed * 2.3) % 1) * 0.4, seed}
		})
	}

	drift(index: number, time: number) {
		const wave = this.waves[index]
		if (Predicate.isUndefined(wave)) return 0
		return (
			(exactSin(time * wave.a * 1.9 + wave.seed * 7) +
				exactSin(time * wave.b * 1.9 + wave.seed * 13) * 0.8 +
				exactSin(time * wave.c * 1.9 + wave.seed * 29) * 0.5) /
			2.3
		)
	}
}

export type Start = SpawnPoint & {readonly seed: number}

export abstract class Body {
	// How far its feet are above the floor, and how fast that grows.
	alt = 0
	vy = 0
	act = NOTHING
	// How many moves it has begun.
	begun = 0
	// Pushed away from who stands too near.
	readonly apart = new Vec()
	balance = 100
	// The way its feet were set.
	base: number
	breath = 0
	// Deterministic simulation clock in seconds (from the shared tick).
	clock = 0
	// Natural walk-off coyote time remaining in seconds.
	coyote = 0
	course = 0
	dash = 0
	dead = false
	guarding = false
	abstract impact(speed: number): boolean
	eager = 0
	// How much of the ground's and the weather's own feel there is: 1 on his way, 0 in a fight, and never any for an enemy.
	envBlend: number
	// Cached deterministic environment sample at current place and clock.
	exposure = 0
	// The way it is told to face, if it is.
	face = 0
	faces = false
	// How the trunk feels the change of speed.
	readonly felt = new Vec()
	// The arm that is only drawn.
	abstract readonly drawn: {readonly paper: number}
	first = true
	readonly gain = new Vec()
	// How hard his cloth is to be blown by a thumb that landed; only for the look.
	gust = 0
	hipYaw: number
	// Jump button currently held (drives variable apex hang and short-hop cut).
	holdingJump = false
	readonly idle = NOTHING
	readonly k: number
	// Which way the wall looks that he last pushed himself off, and as `y` how often he has, until he stands again.
	readonly kicked = new Vec()
	readonly land: Land
	// An enemy always is, a hero on whom he picked.
	locked = false
	leaps = 0
	ledge = 0
	lost = 0
	low = 0
	readonly kind: Kind
	// The foot that stands ahead, 1 for the right one, and how far the body has come round to that.
	lead = 0
	leadShare = 0
	readonly noise: Noise
	readonly place = new Vec()
	posture = 0
	ready = false
	// Landing dodge roll-out buffered right before a hard fall.
	rollBuffered = false
	rooted = 0
	// What it looks at, which is another's own place and moves with it.
	sees = false
	sight = new Vec()
	slack = 0
	slickness = 0
	snow = 0
	marsh = 0
	surface: SurfaceKind = 'stone'
	swayX = 0
	swayZ = 0
	readonly tear = new Tear()
	// The name of a move of anybody's, kept by its number.
	readonly word = wordOf
	time: number
	// One-shot airborne ledge toe-catch guard (reset on touchdown).
	toeCaught = false
	// The hips turned against the way it faces.
	twist = 0
	readonly velocity = new Vec()
	readonly want = new Vec()
	waterDepth = 0
	wetness = 0
	whirl = 0
	windGust = 0
	yaw: number
	yawSpeed = 0

	readonly rig: Rig
	readonly bearing: Bearing
	readonly blade: Blade
	readonly contact: Contact
	readonly feet: Feet
	readonly ground: Ground

	backs = false
	private readonly from = new Vec()
	readonly goal = new Vec()
	heed = 0
	leadSpeed = 0
	pull = 0
	same = 0
	spin = 0
	private readonly began = new Vec()
	private readonly turnedPlace = new Vec()
	turned = 0
	twistSpeed = 0
	slowness = 0
	private readonly moves: readonly Motion[]

	constructor(kind: Kind, land: Land, start: Start) {
		this.land = land
		this.kind = kind
		this.envBlend = kind.foe ? 0 : 1
		this.moves = Record.values(kind.motions)
		this.k = kind.build.k
		this.yaw = start.yaw
		this.base = start.yaw
		this.hipYaw = start.yaw
		this.time = start.seed * 10
		this.noise = new Noise(start.seed)
		this.place.put(start.x, start.y, start.z)
		this.rig = new Rig(kind.build)
		this.ground = new Ground(this, land)
		this.contact = new Contact(this, land)
		this.feet = new Feet(this)
		this.bearing = new Bearing(this)
		this.blade = kind.build.weapon.gate ? new Slab(this) : new Blade(this)
		this.ground.settle()
		this.sampleEnv()
	}

	abstract readonly inCombat: boolean

	get carved() {
		return this.kind.build === SENTINEL || this.kind.build === STALKER
	}

	// Sample the five physical surface/weather states deterministically at the current spot and clock.
	sampleEnv() {
		const x: number = this.place.x
		const y: number = this.place.y
		const z: number = this.place.z
		this.waterDepth = clamp(this.land.water(x, z) - y, 0, this.feel.ground.wade)
		this.surface = this.land.surface(x, z, y)
		const country = Option.getOrUndefined(this.land.country)
		this.snow = country?.map.read(x, z, 'snow') ?? 0
		this.marsh = Predicate.isUndefined(country) ? 0 : smooth(this.land.water(x, z) - y, -0.94, 0.37)
		const sheltered = this.land.roof(x, z, y) < Infinity
		this.wetness = sheltered ? 0 : this.land.rain()
		this.slickness = this.surface === 'stone' ? this.wetness : 0
		this.exposure = sheltered ? 0 : this.land.exposure(x, z, y)
		this.windGust = this.land.wind(this.clock)
	}

	// The nearer an enemy is to losing its balance, the more its body tells.
	get tired() {
		if (this.act.kneels) return 1
		return this.kind.foe ? smooth(this.posture / this.balance, 0.4, 0.8) : 0
	}

	get feel() {
		return this.kind.handling
	}

	get rear() {
		return this.lead === 1 ? 0 : 1
	}

	// The knee he goes down on: the hind one, but across a steep stair the one on the upper side, which finds ground.
	kneels() {
		const s = exactSin(this.yaw) * 0.35
		const c = exactCos(this.yaw) * 0.35
		const y = this.place.y + 0.5
		const rise =
			this.ground.height(this.place.x + c, this.place.z - s, y) -
			this.ground.height(this.place.x - c, this.place.z + s, y)
		if (Math.abs(rise) > 0.2) return rise > 0 ? 0 : 1
		return this.rear
	}

	// So far to his left and ahead of him, in the world.
	local(out: Vec, x: number, z: number, yaw = this.yaw) {
		const s = exactSin(yaw)
		const c = exactCos(yaw)
		return out.put(x * c + z * s, 0, z * c - x * s)
	}

	// The other way round: how far to his left and ahead of him a way in the world goes.
	seen(out: Vec, x: number, z: number, yaw = this.yaw) {
		const s = exactSin(yaw)
		const c = exactCos(yaw)
		return out.put(x * c - z * s, 0, x * s + z * c)
	}

	// What it does that others hear or see.
	abstract tell(name: EventName, at: Vec, power: number): void
	abstract tellStart(): void
	abstract tellDashEnd(): void
	abstract readonly hook: Hook
	// Whether the hand that holds nothing is led further than an arm goes, and where to.
	abstract readonly leads: boolean
	abstract leadHand(hand: Vec, shoulder: Vec, dt: number): void
	abstract bump(at: Vec, along: Vec, power: number): void

	start(name: string, options: StartOptions = {}) {
		if (name === 'leap' && this.hook.waits) return this.act
		const def = this.kind.motions[options.as ?? name] ?? NOTHING.def
		// Whatever he begins on somebody's rope frees him of it, and who falls lets go of his own.
		if (this.hook.towed || def.lying) this.hook.drop()
		this.bearing.hold(def.blend)
		this.act = new Act(name, def, options)
		this.begun = Number.increment(this.begun)
		// What he has done since is not taken back for a rope that is long gone.
		this.hook.rope.down = BACK
		this.bearing.coil = 0
		if (this.alt > 0) for (const step of this.act.steps) step.done = true
		this.tellStart()
		return this.act
	}

	faceTo(yaw: number) {
		this.faces = true
		this.face = yaw
	}

	stop() {
		if (!this.act.on) return
		if (this.alt > 0 && this.act.name !== 'leap') {
			this.start('leap', {t: 0.3})
			return
		}
		this.bearing.hold(this.act.def.out)
		this.act = this.idle
		if (this.feet.mode === 'act') this.feet.mode = 'stand'
		this.feet.settle()
	}

	// A thumb has landed. What is light answers in the next picture, the trunk follows when it can.
	stir() {
		if (this.ready) return
		this.ready = true
		const up = this.goal.put(0, 1, 0).turn(this.blade.turn)
		const back = this.from.put(-exactSin(this.yaw), 0.25, -exactCos(this.yaw))
		const touch: Handling['touch'] = this.feel.touch
		const share = this.act.on ? touch.acting : 1
		this.blade.spin.add(this.turnedPlace.cross(up, back).unit(), touch.blade * share)
		this.blade.gripSpeed.add(back, touch.hand * share)
		this.bearing.lookSpeed.y += touch.head * share
		this.bearing.jolts.head.speed.y += touch.head * share
		this.gust = share
	}

	// Off the ground, at once: a running jump turns only a little, and water holds it back. One that flows out of the last
	// goes a little faster.
	jump(x: number, z: number, gains = 0) {
		this.sampleEnv()
		const jump: Handling['jump'] = this.feel.jump
		const water: Handling['water'] = this.feel.water
		const cur = exactHypot(this.velocity.x, this.velocity.z)
		if (exactHypot(x, z) > this.feel.stick.goes) {
			const more = larger(cur, smaller(jump.flows.most, cur + gains))
			const most = this.hook.rope.fresh > 0 ? larger(jump.most, smaller(cur, this.feel.rope.freshMost)) : jump.most
			const speed = smaller(larger(more, jump.least), most)
			const wish = exactAtan2(x, z)
			const was = exactAtan2(this.velocity.x, this.velocity.z)
			const yaw = cur > 0.5 ? was + clamp(wrap(wish - was), -jump.redirect, jump.redirect) : wish
			this.velocity.x = exactSin(yaw) * speed
			this.velocity.z = exactCos(yaw) * speed
		}
		const env = this.inCombat || this.alt > 0 ? 0 : this.envBlend
		const deep = lerp(water.jumps, water.jumpsLeast, smooth(this.waterDepth, water.jumpsFrom, water.jumpsFull))
		const crest = clamp(this.ground.rise * jump.crest, 0, jump.crestMost) * env
		this.leave(jump.rise * (this.waterDepth > water.jumpsFrom ? lerp(1, deep, env) : 1) + crest)
		this.gain.put(0, 0, 0)
		this.start('leap', {from: 'jump'})
		this.tell('jump', this.place, 1)
	}

	// Something he touches in the air, and has not just come from, that he can push himself off.
	get kicks() {
		if (this.kind.foe || this.coyote > 0 || this.alt < this.feel.jump.kicksFrom || this.act.name !== 'leap') {
			return Option.none()
		}
		return Array.findFirst(
			this.contact.touches,
			wall => wall.x * this.kicked.x + wall.z * this.kicked.z < this.feel.jump.kicksOther
		)
	}

	// Off it, and up again: what he had along it stays.
	kick(wall: {readonly x: number; readonly z: number}) {
		const jump: Handling['jump'] = this.feel.jump
		const into = this.velocity.x * wall.x + this.velocity.z * wall.z
		this.velocity.x += wall.x * (jump.kicks - into)
		this.velocity.z += wall.z * (jump.kicks - into)
		this.kicked.put(wall.x, Number.increment(this.kicked.y), wall.z)
		this.leave(larger(0, jump.kicksUp - jump.kicksLess * Number.decrement(this.kicked.y)))
		this.gain.put(0, 0, 0)
		this.start('leap', {from: 'jump'})
		this.tell('jump', this.place, 1)
	}

	// Into the air with that speed up: whatever hung on the ground before is over.
	leave(up: number, alt = 0.001) {
		this.coyote = 0
		this.toeCaught = false
		this.alt = larger(this.alt, alt)
		this.vy = up
	}

	// A push at the chest, in the world: speed in metres a second, turned into motion of the parts.
	thrust(dir: Vec, power: number, side: number, height: number) {
		this.velocity.add(dir, power)
		const feel: Handling['hitPush'] = this.feel.hitPush
		const chest: Vec = this.bearing.jolts.chest.speed
		const head: Vec = this.bearing.jolts.head.speed
		const hips: Vec = this.bearing.jolts.hips.speed
		const place: Vec = this.bearing.jolts.place.speed
		const way = this.seen(this.from, dir.x, dir.z)
		place.x += way.x * power * feel.place
		place.z += way.z * power * feel.place
		place.y -= power * feel.sinks
		hips.y += way.z * power * feel.hips
		hips.z -= way.x * power * feel.hips
		hips.x += side * power * feel.hipsTurn
		chest.y += way.z * power * feel.chestNod * larger(0.2, height)
		chest.z -= way.x * power * feel.chest
		chest.x += side * power * feel.chestTurn
		head.y -= way.z * power * feel.headNod
		head.z += way.x * power * feel.head
		head.x += side * power * feel.headTurn
		this.blade.spin.y += side * power * feel.bladeTurn
		this.blade.spin.x += dir.z * power * feel.blade
		this.blade.spin.z -= dir.x * power * feel.blade
	}

	private settled() {
		return (
			this.alt <= 0 &&
			this.ground.along >= 0.995 &&
			Math.abs(this.ground.ride) < 0.01 &&
			(this.kind.glides || (this.feet.left.down && this.feet.right.down)) &&
			exactHypot(this.velocity.x, this.velocity.z) < 0.05
		)
	}

	step(dt: number, elapsed: number, clock: number) {
		this.clock = clock
		this.blade.remember()
		this.time += dt
		this.sense(dt)
		if (this.hook.limp) {
			this.hook.drag(dt)
			return
		}
		if (this.dead && this.act.t >= this.act.def.rest && this.settled()) {
			this.lie(dt, elapsed)
			return
		}
		this.leadSpeed += (this.lead - this.leadShare - this.leadSpeed) * (1 - exactExp(-dt * 13))
		this.leadShare += this.leadSpeed * (1 - exactExp(-dt * 13))
		if (this.act.flies) {
			this.hook.travel(dt)
		} else {
			this.hook.rest(dt)
			this.travel(dt)
		}
		// A rescue moves the skeleton and the body on the same tick.
		this.ground.shore(elapsed)
		if (this.kind.glides) this.tear.pass(this.act, dt)
		this.pose(dt)
	}

	// What the place, the weather and the fight do to him now.
	private sense(dt: number) {
		if (!this.kind.foe) {
			const soil: Handling['soil'] = this.feel.soil
			this.envBlend = this.inCombat
				? this.envBlend - this.envBlend * (1 - exactExp(-dt * soil.fades))
				: this.envBlend + (1 - this.envBlend) * (1 - exactExp(-dt * soil.returns))
			if (this.envBlend < 0.002) this.envBlend = 0
			else if (this.envBlend > 0.998) this.envBlend = 1
		}
		this.sampleEnv()
		this.breath += this.dead ? 0 : dt * (1.75 + this.feet.gone * 2.2 + this.tired * 3)
		this.slack = this.dead ? smaller(1, this.slack + dt * 2) : 0
	}

	// Nothing of it moves by itself any more once settled on the ground.
	private lie(dt: number, elapsed: number) {
		this.velocity.put(0, 0, 0)
		this.gain.put(0, 0, 0)
		this.act.t += dt
		this.ground.shore(elapsed)
	}

	pose(dt: number) {
		this.rig.lies = this.act.def.lying
		this.feet.walk(dt)
		this.bearing.pose(dt)
		if (this.dead && this.act.t > this.act.def.drops) {
			this.blade.drop(dt)
		} else {
			this.blade.dropped = false
			this.blade.wield(dt)
		}
		this.first = false
	}

	// The stick is a wish. One that keeps turning the same way, past a half turn without a rest, is followed as a weight
	// can: up to half a turn a second he runs the curve; faster, he brakes and turns on the spot in short steps; faster than
	// that he stands, feet planted, and only chest and head go along. The moment it holds a direction all of this is gone.
	private mull(dt: number) {
		const wishes = exactHypot(this.want.x, this.want.z) >= this.feel.stick.goes
		const to = exactAtan2(this.want.x, this.want.z)
		if (!wishes || this.act.on || this.alt > 0) {
			this.turned = 0
			this.same = 0
			this.whirl = 0
			if (wishes) this.heed = to
			this.rooted *= exactExp(-dt * this.feel.whirl.freesOff)
			return
		}
		this.count(wrap(to - this.heed), dt)
		this.heed = to
		const whirl: Handling['whirl'] = this.feel.whirl
		const rounds = Math.abs(this.spin) / (2 * Math.PI)
		const on = smooth(Math.abs(this.turned), whirl.from, whirl.to)
		this.whirl = on * smooth(rounds, whirl.brakes, whirl.turns)
		const roots = on * smooth(rounds, whirl.roots, whirl.stands)
		this.rooted += (roots - this.rooted) * (1 - exactExp(-dt * (on > 0 ? whirl.plants : whirl.frees)))
		const share = 1 - exactExp(-dt * 14)
		this.swayX += (exactSin(to - this.yaw) - this.swayX) * share
		this.swayZ += (exactCos(to - this.yaw) - this.swayZ) * share
		if (this.whirl > 0) this.want.scale((1 - this.whirl) * (1 - this.whirl))
	}

	// How far the stick has gone round without a rest, and how fast.
	private count(by: number, dt: number) {
		const rests: number = this.feel.whirl.rests
		this.same += dt
		if (Math.abs(by) <= 0.02) {
			if (this.same > rests) this.turned = 0
			return
		}
		if (this.same > rests || by * this.turned < 0) {
			this.turned = 0
			this.spin = 0
		}
		const share = this.turned === 0 ? 1 : smaller(1, this.same * 9)
		this.spin += (by / larger(this.same, dt) - this.spin) * share
		this.turned += by
		this.same = 0
	}

	// How hard and how soon his legs pull him to what the stick asks. A weight already on its way is turned round, not
	// swapped.
	private grip(act: Act) {
		const move: Handling['move'] = this.feel.move
		const fast = exactHypot(this.velocity.x, this.velocity.z)
		const wish = exactHypot(this.goal.x, this.goal.z)
		// More than nothing: he turns round.
		const turns = move.againstFrom * fast * wish - (this.velocity.x * this.goal.x + this.velocity.z * this.goal.z)
		this.pull = !act.on && (turns > 0 || this.whirl > 0) ? lerp(move.against, move.tired, this.tired) : move.pull
		this.slowness = move.late
		if (!act.on && this.alt <= 0 && this.envBlend > 0) this.gripOn(fast, wish, turns)
		if (!act.on && this.alt <= 0) this.sheds(lerp(move.shedsSlow, move.sheds, smooth(wish, 3.5, 6.5)))
	}

	// Faster than his legs run him, he does not brake for that: what a dash, a rope or a jump gave him wears off.
	private sheds(by: number) {
		const fast = exactHypot(this.velocity.x, this.velocity.z)
		const wish = exactHypot(this.goal.x, this.goal.z)
		const along = this.velocity.x * this.goal.x + this.velocity.z * this.goal.z
		if (this.kind.foe || wish <= this.feel.stick.goes || along < 0.5 * fast * wish) return
		this.goal.scale(larger(1, (fast - by * this.slowness) / wish))
	}

	// What the ground gives and takes of it.
	private gripOn(fast: number, wish: number, turns: number) {
		const soil: Handling['soil'] = this.feel.soil
		this.pull *= 1 - this.envBlend * (soil.snow * this.snow + soil.marsh * this.marsh)
		if (turns > 0 || (fast > 1.2 && wish < 0.3)) this.pull *= 1 - soil.slick * this.slickness * this.envBlend
		else if (fast < 3.5 && wish > 1) this.pushOff()
	}

	// Dry stone holds his foot as he starts.
	private pushOff() {
		if (this.surface !== 'stone' || this.wetness >= 0.25 || this.waterDepth > this.feel.water.from) return
		const soil: Handling['soil'] = this.feel.soil
		this.pull *= 1 + soil.dry * this.envBlend
		this.slowness = lerp(this.feel.move.late, soil.dryLate, this.envBlend)
	}

	// One step of the whole mass over the ground: what the stick and the move ask for, what the legs can give of it, then
	// the walls and the floor of the place he comes to.
	travel(dt: number) {
		this.mull(dt)
		const act: Act = this.act
		this.began.set(this.place)
		this.contact.steer(dt)
		this.goal.set(this.contact.way)
		this.grip(act)
		if (act.on) this.drive(act, dt)
		if (act.hurled) this.pull = larger(this.pull, 6 * (exactHypot(this.velocity.x, this.velocity.z) - 3))
		this.dashOn(act, dt)
		this.fly(dt)
		this.quicken(act, dt)
		// How fast he comes to a ledge, before it stops him.
		const wish = this.kind.foe || act.on ? 0 : exactHypot(this.want.x, this.want.z)
		const comes = wish > 0.1 ? (this.velocity.x * this.want.x + this.velocity.z * this.want.z) / wish : 0
		this.place.x += (this.velocity.x + this.apart.x) * dt
		this.place.z += (this.velocity.z + this.apart.z) * dt
		if (this.act.def.lying && this.alt <= 0) this.ground.fallRoom(dt)
		this.contact.block(dt)
		this.ground.walk(dt, this.began, larger(0, comes))
		// What trunk and feet feel of it is slower than the ground's own pull.
		const late = 1 - exactExp(-dt * this.feel.lean.feels)
		this.felt.x += (this.gain.x - this.felt.x) * late
		this.felt.z += (this.gain.z - this.felt.z) * late
		this.turnHips(act, dt)
		this.turn(act, dt)
	}

	// Speed grows towards the goal by no more than the pull, and the pull itself comes on softly.
	private quicken(act: Act, dt: number) {
		const ax = (this.goal.x - this.velocity.x) / this.slowness
		const az = (this.goal.z - this.velocity.z) / this.slowness
		const wanted = exactHypot(ax, az)
		const cap = smaller(this.pull, wanted) / (wanted === 0 ? 1 : wanted)
		const jx = ax * cap - this.gain.x
		const jz = az * cap - this.gain.z
		const jolt = exactHypot(jx, jz)
		const most = act.on ? this.feel.move.joltActing : this.feel.move.jolt
		const share = smaller(1, (most * dt) / (jolt === 0 ? 1 : jolt))
		this.gain.x += jx * share
		this.gain.z += jz * share
		this.velocity.x += this.gain.x * dt
		this.velocity.z += this.gain.z * dt
	}

	// In the air on a rope the ground's pull leaves him.
	hang(dt: number) {
		const share = exactExp(-dt * 12)
		this.felt.x *= share
		this.felt.z *= share
		this.twist *= exactExp(-dt * 14)
		this.twistSpeed = 0
		this.dash *= exactExp(-dt * 30)
	}

	private steers(act: Act) {
		if (act.name !== 'leap') return this.feel.move.air
		if (act.t <= DT) return 0
		return this.released ? this.feel.rope.steers : lerp(this.feel.move.air, this.feel.move.apex, this.apex)
	}

	private steerPull(act: Act) {
		if (act.def.steer) {
			this.pull = this.steers(act)
			this.sheds(this.feel.move.shedsAir)
		} else if (act.winds) {
			this.pull = this.feel.load.pull
		} else if (act.roams) {
			this.pull = this.feel.move.roams
		} else {
			this.brake(act)
		}
	}

	private goOn(act: Act, dt: number) {
		const catches = act.def.heavy && act.let && act.t < act.def.hold
		act.pass(dt * act.pace * (catches ? this.feel.load.catches : 1), dt, this.feel.load.longest)
		// Let go of while he still turns: the turn first.
		if (act.leaves && this.faces && Math.abs(wrap(this.face - this.yaw)) > 0.12) act.wound()
	}

	// The clock of the move, and the speed it asks for.
	private drive(act: Act, dt: number) {
		this.goOn(act, dt)
		this.steerPull(act)
		if (act.lunges && act.t > act.def.lunge.from) this.lunge(act, act.pace, dt)
		if (act.kneels && !act.halt && this.alt <= 0) this.contact.inwards(dt)
		if (act.t >= act.def.dur && !this.dead) this.stop()
	}

	private brake(act: Act) {
		const stop: Handling['stop'] = this.feel.stop
		this.goal.put(0, 0, 0)
		if (act.kneels && act.halt) {
			this.pull = stop.kneels
		} else if (act.def.brake > 0) {
			this.pull = act.def.brake * lerp(1, stop.tired, this.tired)
		} else if (act.def.grip > 0) {
			this.pull = act.def.grip
		} else if (act.def.lunge.to > 0 && act.t > act.def.lunge.to) {
			this.pull = stop.ends
			this.slowness = stop.endsLate
		} else {
			this.pull = stop.brakes
		}
	}

	// A bell of speed.
	private lunge(act: Act, rate: number, dt: number) {
		const lunge: Motion['lunge'] = act.def.lunge
		const lasts = lunge.to - lunge.from
		const u = (act.t - lunge.from) / lasts
		const bell = lunge.flat
			? ((lunge.far * act.reach) / lasts / 0.755) *
				smaller(smaller(1, (act.t - lunge.from) / 0.008 + 0.4), (1 - u) / 0.5 + 0.06)
			: ((lunge.far * act.reach) / lasts) * (1 - exactCos(2 * Math.PI * u)) * rate
		const angle = (act.def.snap && this.faces ? this.face : this.yaw) + act.dir
		const speed = act.def.dash ? larger(bell, this.dashEnds) : bell
		const deep = act.def.dash ? smooth(this.waterDepth - this.alt, 0, 0.8) : 0
		const drag = this.feel.dash.wade * deep * this.envBlend
		this.goal.x += exactSin(angle) * speed * (1 - drag)
		this.goal.z += exactCos(angle) * speed * (1 - drag)
		const most: number = this.feel.move.lunges
		this.pull = most
		this.slowness = this.feel.move.lungesLate
		if (lunge.flat) {
			this.velocity.x = this.goal.x
			this.velocity.z = this.goal.z
			this.gain.put(0, 0, 0)
		} else if (act.def.snap) {
			this.gain.x = clamp((this.goal.x - this.velocity.x) / dt, -most, most)
			this.gain.z = clamp((this.goal.z - this.velocity.z) / dt, -most, most)
			this.velocity.x = this.goal.x - this.gain.x * dt
			this.velocity.z = this.goal.z - this.gain.z * dt
		}
	}

	// What a dash hands over to his legs at its end.
	private get dashEnds() {
		const dash: Handling['dash'] = this.feel.dash
		return exactHypot(this.contact.way.x, this.contact.way.z) > 0.3 ? dash.carries : dash.carriesStill
	}

	private dashOn(act: Act, dt: number) {
		const dashes = act.def.dash && act.t < act.def.lunge.to
		this.dash += ((dashes ? 1 : 0) - this.dash) * (1 - exactExp(-dt * 45))
		if (!act.def.dash || dashes || act.halt) return
		act.stand()
		this.gain.put(0, 0, 0)
		this.tellDashEnd()
	}

	// The hips turn towards where it goes, up to where the back allows; going back they turn the other way.
	private turnHips(act: Act, dt: number) {
		const speed = exactHypot(this.velocity.x, this.velocity.z)
		const goes = speed > 0.2 && !act.on ? wrap(exactAtan2(this.velocity.x, this.velocity.z) - this.yaw) : 0
		const angle = act.def.dash ? act.dir : goes
		this.backs = Math.abs(angle) > (this.backs ? 1.65 : 1.95)
		const to =
			clamp(this.backs ? wrap(angle + Math.PI) : angle, -1.02, 1.02) * (act.def.dash ? 1 : smooth(speed, 0.5, 2))
		const stiff = act.def.dash ? this.feel.turn.hipsDash : this.feel.turn.hips
		this.twistSpeed += ((to - this.twist) * stiff * stiff - 2 * stiff * this.twistSpeed) * dt
		this.twist += this.twistSpeed * dt
	}

	// Which way it wants to face.
	private facing(act: Act) {
		if (this.faces && (!act.on || act.t < act.def.track)) return this.face
		if (act.on) return this.yaw
		if (this.contact.press > 0.5 && exactHypot(this.contact.way.x, this.contact.way.z) < 0.3) {
			return exactAtan2(-this.contact.pressed.x, -this.contact.pressed.z) - 1.15
		}
		if (exactHypot(this.goal.x, this.goal.z) <= 0.3) return this.yaw
		const leads: number = this.feel.turn.leads
		return exactAtan2(this.goal.x * leads + this.velocity.x, this.goal.z * leads + this.velocity.z)
	}

	// How far his way is from where he faces.
	private keen() {
		if (exactHypot(this.goal.x, this.goal.z) <= 0.3) return 0
		return clamp(wrap(exactAtan2(this.contact.way.x, this.contact.way.z) - this.yaw), -1, 1)
	}

	// Turning on the spot as fast as the stick goes round.
	private spun(free: number) {
		return lerp(
			free,
			Math.sign(this.spin) * smaller(Math.abs(this.spin), this.feel.turn.pivot) * (1 - this.rooted),
			this.whirl
		)
	}

	// How fast a move lets him turn. Loading, one sees him turn.
	private swiftest(act: Act) {
		if (act.def.heavy) return act.let ? this.feel.turn.slow : this.feel.load.turns
		return act.def.turn > 20 ? this.feel.turn.most : this.feel.turn.slow
	}

	private turn(act: Act, dt: number) {
		const off = wrap(this.facing(act) - this.yaw)
		const keen = act.on || this.faces ? 0 : this.keen()
		this.eager += (keen - this.eager) * (1 - exactExp(-dt * this.feel.turn.looks))
		if (act.on) this.turnWith(act, off, dt)
		else this.turnFree(off, dt)
		this.yaw += this.yawSpeed * dt
	}

	private turnWith(act: Act, off: number, dt: number) {
		const turn: Handling['turn'] = this.feel.turn
		const stiff = act.def.heavy ? turn.stiff : act.def.turn
		const most = this.swiftest(act)
		this.turnAt(clamp(off * stiff * turn.eases, -most, most), stiff, stiff < 20 ? turn.pushSlow : turn.push, dt)
		if (act.t > act.def.spin.from && act.t < act.def.spin.to) this.yawSpeed = roundSpeed(act)
	}

	private turnFree(off: number, dt: number) {
		const turn: Handling['turn'] = this.feel.turn
		const free = clamp(off * turn.stiff * turn.eases, -turn.most, turn.most)
		this.turnAt(this.whirl > 0 && !this.faces ? this.spun(free) : free, turn.stiff, turn.push, dt)
		if (this.alt <= 0 && !this.kind.glides) this.waitForFeet(dt)
	}

	private turnAt(speed: number, stiff: number, strong: number, dt: number) {
		this.yawSpeed += clamp((speed - this.yawSpeed) * stiff * this.feel.turn.answers, -strong, strong) * dt
	}

	// Hips turn no further over a foot that stands than a leg can: the foot goes first, at once, then they follow.
	private waitForFeet(dt: number) {
		const speed = this.yawSpeed + this.twistSpeed
		const left: Foot = this.feet.left
		const right: Foot = this.feet.right
		const up = !left.down || !right.down
		const goes = left.leads(speed, {up})
		this.heldBy(left, speed, dt)
		right.leads(speed, {up: up || goes})
		this.heldBy(right, speed, dt)
	}

	private heldBy(foot: Foot, speed: number, dt: number) {
		// On his way he swings round on the ball of it.
		const swings = this.feet.mode === 'go' ? this.feel.turn.swings : 0
		const room = larger(swings, larger(0, foot.opens(speed) - 0.03) / dt)
		if (!foot.down || Math.abs(speed) <= room) return
		this.yawSpeed *= room / Math.abs(speed)
		this.twistSpeed *= room / Math.abs(speed)
	}

	// The cut out of a jump: held in the air, then straight down with it.
	private plunge(dt: number) {
		// A cut can launch a dive but cannot brake a fall or hold it at 15 m/s.
		const speed = -this.feel.fall.plunge
		if (this.vy < speed || (this.vy < -9 && this.alt > 5)) {
			this.vy -= this.gravity() * dt
		} else if (this.vy >= -9 && this.act.t < this.act.def.falls) {
			this.vy += (this.feel.fall.poise - this.vy) * (1 - exactExp(-dt * this.feel.fall.poises))
		} else {
			this.vy = speed
		}
		if (this.act.let || this.act.t <= this.act.def.falls) return
		this.act.t = this.act.def.falls
		if (this.alt < 0.62) this.act.let = true
	}

	private climbSpeed() {
		const t: number = this.act.t
		const middle = t < 0.58 ? ([0.4, 0.58, 0.58 - 0.5] as const) : ([0.58, 0.98, 1 - 0.58] as const)
		const [start, end, rise] = t < 0.4 ? ([0.17, 0.4, 0.5] as const) : middle
		const duration = end - start
		const u = (t - start) / duration
		return ((this.act.reach * rise) / duration) * (t < 0.4 ? 1.6 * (1 - u) + 0.2 : 6 * u * (1 - u))
	}

	// On a rope: where his speed takes him, as far as walls, roofs and the ground let him.
	sail(dt: number) {
		this.began.set(this.place)
		this.place.x += this.velocity.x * dt
		this.place.z += this.velocity.z * dt
		this.contact.block(dt)
		this.rises(dt)
		if (this.alt <= 0) this.touchdown()
		this.ground.walk(dt, this.began)
		// Over water his boots skim it: there is no swinging along under it.
		const low = this.land.water(this.place.x, this.place.z) - this.place.y
		if (this.alt < low) this.hook.rope.skims(low)
	}

	private rises(dt: number) {
		const room = this.land.roof(this.place.x, this.place.z, this.place.y + this.alt) - this.place.y - 1.95 * this.k
		this.alt += this.vy * dt
		if (this.vy > 0 && this.alt > room) {
			this.alt = larger(0, room)
			this.vy = 0
		}
	}

	// Let go by a rope, and still in the air.
	get released() {
		return this.act.name === 'leap' && this.act.from === 'swing'
	}

	// How near he is to the top of a jump held long.
	private get apex() {
		const jump: Handling['jump'] = this.feel.jump
		return this.holdingJump ? 1 - smooth(Math.abs(this.vy), jump.hangsTo, jump.hangsFrom) : 0
	}

	// Metres a second squared. A jump hangs at its top while the thumb is held and is cut short once it is lifted; in a long
	// drop he catches up with ground that falls away under him.
	private gravity() {
		const fall: Handling['fall'] = this.feel.fall
		const jump: Handling['jump'] = this.feel.jump
		const free = this.act.from !== 'jump' || this.toeCaught
		const rising = this.holdingJump || this.vy <= jump.shortensTo ? lerp(1, jump.hangs, this.apex) : jump.shortens
		const falls = lerp(1, this.released ? this.feel.rope.sinks : fall.falls, smooth(-this.vy, 0, fall.fallsFrom))
		const more = fall.more * (this.released ? 0.35 : 1)
		const flies = this.released && this.vy > 0 ? this.feel.rope.rises : 1
		return fall.gravity * flies * (free ? 1 : rising) * falls + more * smooth(-this.vy, fall.from, fall.to)
	}

	// Up a wall by his hands, and over its edge.
	private climbUp(dt: number) {
		if (this.act.t < 0.98) this.vy = this.climbSpeed()
		else if (this.act.t < 1.48 && this.alt > 0.5) this.vy = 0.02
		else this.vy -= this.gravity() * dt
	}

	private drop(dt: number) {
		const def: Motion = this.act.def
		if (def.dash && this.act.t < def.lunge.to && this.vy > -this.feel.dash.tooFast) this.vy = 0
		else if (def.falls > 0) this.plunge(dt)
		else this.vy -= this.gravity() * dt
		if (def.dash || def.falls > 0 || this.alt >= this.waterDepth) return
		// Displaced water lifts a rising boot and brakes a descending one.
		const water: Handling['water'] = this.feel.water
		const immersed = smooth(this.waterDepth - this.alt, 0, water.jumpsFull) * this.envBlend
		this.vy += (water.lifts - water.brakes * smaller(0, this.vy)) * immersed * dt
	}

	private fly(dt: number) {
		const climbs = this.act.name === 'clamber'
		if (climbs && this.act.t >= 0.17 && !this.act.halt) {
			this.act.stand()
			this.alt = 0.001
			this.tell('jump', this.place, 1)
		}
		if (this.alt <= 0) {
			this.coyote = 0
			return
		}
		this.coyote = larger(0, this.coyote - dt)
		if (climbs) this.climbUp(dt)
		else this.drop(dt)
		this.rises(dt)
		if (this.alt <= 0) this.touchdown()
	}

	// He stands again, or lands so hard that he has to catch himself.
	private settleLanding(act: Act, speed: number) {
		if (this.thuds(act, speed)) {
			this.start('thud')
			this.velocity.scale(this.rollBuffered ? this.feel.fall.rolls : this.feel.fall.keeps)
			return
		}
		this.rollBuffered = false
		// In the air by himself: it is over once he stands.
		if (act.def.steer && !act.def.hangs) this.stop()
		else if (act.def.falls > 0) this.velocity.scale(this.feel.fall.plungeKeeps)
	}

	private thuds(act: Act, speed: number) {
		if (this.dead || act.def.lying || act.def.falls !== 0) return false
		const soft = this.surface === 'sand' || this.surface === 'earth' ? this.feel.fall.soft * this.envBlend : 0
		// Flung far he comes down at a slant, and runs on.
		const slant = this.released ? smaller(8, exactHypot(this.velocity.x, this.velocity.z) * 0.6) : 0
		return speed > this.feel.fall.hard + soft + slant
	}

	touchdown() {
		if (this.hook.waits) {
			this.alt = 0
			this.vy = 0
			return
		}
		if (this.hook.meets()) return
		const act: Act = this.act
		const speed = -this.vy
		this.alt = 0
		this.vy = 0
		this.coyote = 0
		this.kicked.put(0, 0, 0)
		this.toeCaught = false
		this.bearing.liftSpeed -= smaller(this.feel.fall.dipsMost, speed * this.feel.fall.dips)
		this.feet.land()
		if (!this.kind.foe || (speed > 3 && !this.kind.glides)) this.tell('land', this.place, speed / this.feel.jump.rise)
		if (!this.kind.foe && !this.dead && this.impact(speed)) {
			this.rollBuffered = false
			return
		}
		this.settleLanding(act, speed)
		if (this.act.flies) this.stop()
	}

	// Moved out of something in the same step: planted feet stay, the legs follow.
	shove(x: number, z: number, share: number) {
		if (x === 0 && z === 0) return
		const by = this.goal.put(x, this.dead ? this.ground.rail.x * x + this.ground.rail.z * z : 0, z)
		this.place.add(by, share)
		for (const bone of this.carved ? this.rig.bones : this.rig.upperBones) bone.at.add(by)
		this.moveArms(by)
		this.blade.shove(by)
		if (!this.carved) this.feet.shove(by)
		this.rig.solid()
	}

	private moveArms(by: Vec) {
		for (const arm of this.rig.arms) {
			arm.grip.add(by)
			arm.shoulder.add(by)
		}
	}

	// A head under a roof ends the jump.
	duck(by: number) {
		const down = smaller(by, this.alt)
		this.alt -= down
		this.vy = smaller(this.vy, 0)
		for (const bone of this.rig.bones) bone.at.y -= down
		for (const place of this.blade.places()) place.y -= down
		this.moveArms(this.from.put(0, -down, 0))
		if (!this.carved) {
			for (const foot of this.feet.pair) {
				foot.ankle.y = larger(foot.ankle.y - down, this.place.y + this.rig.build.ankle)
				foot.leg.stand(this.rig, foot)
			}
		}
		this.rig.solid()
	}

	// All of him goes along as he lies.
	drag(by: Vec) {
		this.place.add(by)
		this.contact.trust(this.place)
		for (const bone of this.rig.bones) bone.at.add(by)
		for (const spot of [...this.blade.places(), ...this.blade.palms]) spot.add(by)
		this.moveArms(by)
		for (const foot of this.feet.pair) for (const spot of [foot.ankle, foot.ball, foot.from, foot.to]) spot.add(by)
	}

	private keepAct(tape: Tape) {
		const name = wordOf(tape, this.act.name)
		const def = Array.takeWhile(this.moves, move => move.name !== this.act.def.name).length
		const move = this.moves[tape.num(def)]
		if (tape.loads) this.act = String.isEmpty(name) ? this.idle : new Act(name, move)
		this.act.from = wordOf(tape, this.act.from)
		tape.keep(this, 'act')
	}

	keep(tape: Tape) {
		this.keepAct(tape)
		if (this.kind.glides) this.tear.keep(tape)
		tape.keep(this, 'alt', 'balance', 'base', 'begun', 'breath', 'clock', 'coyote', 'course', 'dash', 'eager')
		tape.keep(this, 'envBlend', 'face', 'heed', 'hipYaw', 'lead', 'leadShare', 'leadSpeed', 'posture', 'pull')
		tape.keep(this, 'rooted', 'same', 'slack', 'slowness', 'spin', 'swayX', 'swayZ', 'time', 'leaps', 'ledge')
		tape.keep(this, 'lost', 'low', 'turned', 'twist', 'twistSpeed', 'vy', 'whirl', 'yaw', 'yawSpeed', 'backs')
		tape.keep(this, 'guarding', 'dead', 'faces', 'first', 'ready', 'rollBuffered', 'sees', 'toeCaught')
		tape.keep(this, 'apart', 'felt', 'gain', 'goal', 'kicked', 'place', 'velocity', 'want')
		tape.keep(this, 'rig', 'ground', 'contact', 'feet', 'bearing', 'blade')
		if (tape.loads) this.sampleEnv()
	}
}

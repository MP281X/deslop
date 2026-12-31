// One living body: it wants, it has speed and balance, its feet hold the ground, the weapon weighs. Nothing here is a
// timeline of the whole; moves only pull at it.
import {Array, Number, Option, Predicate, Record, Schema, String, Struct} from 'effect'

import {Act} from './act.ts'
import {Bearing} from './bearing.ts'
import {Blade} from './blade.ts'
import {Contact} from './contact.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {Feet} from './feet.ts'
import {Ground} from './ground.ts'
import type {Hook} from './hook.ts'
import type {Land, Ride, SurfaceKind} from './land.ts'
import {clamp, ease, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Keys, Motion, Pose} from './motion.ts'
import {CAGED_CARRY, CAGED_MOTIONS, CAGED_SPENT} from './motions-caged.ts'
import {DOORMAN_CARRY, DOORMAN_MOTIONS, DOORMAN_SPENT} from './motions-doorman.ts'
import {HALF_CARRY, HALF_MOTIONS, HALF_SPENT} from './motions-half.ts'
import {TORN_CARRY, TORN_MOTIONS, TORN_SPENT} from './motions-torn.ts'
import {FOE_CARRY, FOE_MOTIONS, HERO_CARRY, HERO_MOTIONS, SPENT} from './motions.ts'
import {CAGED, DOORMAN, FOE, HALF, HERO, Rig, TORN} from './skeleton.ts'
import type {Build} from './skeleton.ts'
import {Slab} from './slab.ts'
import type {Tape} from './tape.ts'
import {Tear} from './tear.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

const WALKER = {glides: false, runs: false, stout: false}
// Metres a second up, metres a second squared down: a metre high, 0.63 s long.
export const RISE = 6.3
// Metres a second that make a hard landing.
const HARD = 9.5
// Radians a second he turns on the spot, in steps.
const PIVOT = 5
// Maximum instantaneous air heading redirect on takeoff (25 degrees).
export const MAX_JUMP_REDIRECT = (25 * Math.PI) / 180
const NOTHING = new Act('')

export type BodyTraits = {
	readonly build: Build
	readonly carry: Keys
	// It takes no steps.
	readonly glides: boolean
	// Its life and its hidden balance against the first enemy's.
	readonly holds: number
	readonly lives: number
	readonly motions: Readonly<Record<string, Motion>>
	// It runs by nature: it slides rather than turns round, and trails its weapon early.
	readonly runs: boolean
	// Hardly any balance left.
	readonly spent: Pose
	// It bears a blow sooner than others.
	readonly stout: boolean
	// Kilograms: on the hook an enemy lighter than he is comes to him, and to any other he goes himself.
	readonly weight: number
}

function enemy<Name extends string>(name: Name, traits: BodyTraits) {
	return {...traits, foe: true, name}
}

// Every kind of enemy, by the number it goes by between server and phone.
export const ENEMY_KINDS = [
	enemy('first', {
		...WALKER,
		build: FOE,
		carry: FOE_CARRY,
		holds: 1,
		lives: 1,
		motions: FOE_MOTIONS,
		spent: SPENT,
		weight: 400
	}),
	enemy('caged', {
		...WALKER,
		build: CAGED,
		carry: CAGED_CARRY,
		holds: 1.3,
		lives: 1.3,
		motions: CAGED_MOTIONS,
		runs: true,
		spent: CAGED_SPENT,
		weight: 60
	}),
	enemy('half', {
		...WALKER,
		build: HALF,
		carry: HALF_CARRY,
		holds: 1.3,
		lives: 1.4,
		motions: HALF_MOTIONS,
		spent: HALF_SPENT,
		stout: true,
		weight: 300
	}),
	enemy('torn', {
		...WALKER,
		build: TORN,
		carry: TORN_CARRY,
		glides: true,
		holds: 1.1,
		lives: 1.4,
		motions: TORN_MOTIONS,
		spent: TORN_SPENT,
		weight: 25
	}),
	enemy('doorman', {
		...WALKER,
		build: DOORMAN,
		carry: DOORMAN_CARRY,
		holds: 1.625,
		lives: 3.97,
		motions: DOORMAN_MOTIONS,
		spent: DOORMAN_SPENT,
		weight: 900
	})
] as const

export const EnemyName = Schema.Literals(Array.map(ENEMY_KINDS, Struct.get('name')))
export type KindName = typeof KindName.Type
export const KindName = Schema.Literals(['hero', ...EnemyName.literals])
export type Kind = BodyTraits & {readonly foe: boolean; readonly name: KindName}

export const HERO_KIND: Kind = {
	...WALKER,
	build: HERO,
	carry: HERO_CARRY,
	foe: false,
	holds: 1,
	lives: 1,
	motions: HERO_MOTIONS,
	name: 'hero',
	spent: SPENT,
	weight: 90
}

export function enemyAt(index: number) {
	return ENEMY_KINDS[index] ?? ENEMY_KINDS[0]
}

// Once round itself: up to its speed, and out of it.
function roundSpeed(act: Act) {
	const u = (act.t - act.def.spin.from) / (act.def.spin.to - act.def.spin.from)
	const soft = u < 0.3 ? ease(u / 0.3) : 1
	return (
		(act.def.spin.by / (act.def.spin.to - act.def.spin.from) / 0.7) * (u > 0.7 ? ease((1 - u) / 0.3) : soft) * act.rate
	)
}

// The names a move goes by, kept as their place here. Some stand for several moves.
const WORDS = Array.dedupe([
	'',
	'jump',
	'stagger',
	...Record.keys(HERO_MOTIONS),
	...Array.flatMap(ENEMY_KINDS, kind => Record.keys(kind.motions))
])

export function wordOf(tape: Tape, word: string) {
	return WORDS[tape.num(Array.takeWhile(WORDS, known => known !== word).length)] ?? ''
}

// Carried along with what he stands on.
function carryAlong(spot: Vec, from: Vec, by: Ride) {
	const x = spot.x - from.x
	const z = spot.z - from.z
	const c = exactCos(by.turn)
	const s = exactSin(by.turn)
	spot.put(from.x + x * c + z * s + by.dx, spot.y + by.dy, from.z + z * c - x * s + by.dz)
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

export type StartOptions = {
	readonly as?: string
	readonly dir?: number
	readonly from?: string
	readonly reach?: number
	readonly t?: number
}

export type Start = {
	readonly seed: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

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
	// Smooth combat-neutral fade for environmental modifiers (1 = free traversal, 0 = locked/combat).
	envBlend = 1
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
	readonly land: Land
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

	private backs = false
	private readonly from = new Vec()
	private readonly goal = new Vec()
	private heed = 0
	private leadSpeed = 0
	private pull = 0
	private same = 0
	private spin = 0
	private readonly began = new Vec()
	private readonly turnedPlace = new Vec()
	private turned = 0
	private twistSpeed = 0
	private slowness = 0
	private readonly moves: readonly Motion[]

	constructor(kind: Kind, land: Land, start: Start) {
		this.land = land
		this.kind = kind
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

	// Sample the five physical surface/weather states deterministically at the current spot and clock.
	sampleEnv() {
		const x = this.place.x
		const y = this.place.y
		const z = this.place.z
		this.waterDepth = clamp(this.land.water(x, z) - y, 0, 0.85)
		this.surface = this.land.surface(x, z, y)
		const country = Option.getOrUndefined(this.land.country)
		this.snow = country?.map.read(x, z, 'snow') ?? 0
		this.marsh = Predicate.isUndefined(country) ? 0 : smooth(this.land.water(x, z) - y, -0.94, 0.37)
		const sheltered = this.land.roof(x, z, y) < Infinity
		this.wetness = sheltered ? 0 : this.land.rain(this.clock)
		this.slickness = this.surface === 'stone' ? this.wetness : 0
		if (this.land.slick(x, z, y)) this.slickness = 1
		this.exposure = sheltered ? 0 : this.land.exposure(x, z, y)
		this.windGust = this.land.wind(this.clock)
	}

	// The nearer an enemy is to losing its balance, the more its body tells.
	get tired() {
		if (this.act.kneels) return 1
		return this.kind.foe ? smooth(this.posture / this.balance, 0.4, 0.8) : 0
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

	local(out: Vec, x: number, z: number) {
		const s = exactSin(this.yaw)
		const c = exactCos(this.yaw)
		return out.put(x * c + z * s, 0, z * c - x * s)
	}

	// What it does that others hear or see.
	abstract tell(name: string, at: Vec, power: number): void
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
		this.act = new Act(name, def)
		this.begun = Number.increment(this.begun)
		this.act.t = options.t ?? 0
		this.act.reach = options.reach ?? 1
		this.act.dir = options.dir ?? 0
		this.act.from = options.from ?? ''
		this.bearing.coil = 0
		if (this.alt > 0) for (const step of this.act.steps) step.done = true
		this.tell(name, this.place, 1)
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
		const share = this.act.on ? 0.5 : 1
		this.blade.spin.add(this.turnedPlace.cross(up, back).unit(), 1.75 * share)
		this.blade.gripSpeed.add(back, 0.3 * share)
		this.bearing.lookSpeed.y += 0.5 * share
		this.bearing.kicks.head.y += 0.5 * share
		this.gust = share
	}

	// Off the ground, at once.
	jump(x: number, z: number) {
		this.sampleEnv()
		const wish = exactHypot(x, z)
		const cur = exactHypot(this.velocity.x, this.velocity.z)
		if (wish > 0.3) {
			const speed = larger(cur, 4.4)
			const wishYaw = exactAtan2(x, z)
			const curYaw = exactAtan2(this.velocity.x, this.velocity.z)
			const yaw = cur > 0.5 ? curYaw + clamp(wrap(wishYaw - curYaw), -MAX_JUMP_REDIRECT, MAX_JUMP_REDIRECT) : wishYaw
			this.velocity.x = exactSin(yaw) * speed
			this.velocity.z = exactCos(yaw) * speed
		}
		const env = this.inCombat ? 0 : this.envBlend
		const waterCut =
			this.alt <= 0 && this.waterDepth > 0.25 ? lerp(1, lerp(0.95, 0.82, smooth(this.waterDepth, 0.25, 0.7)), env) : 1
		const crest = this.alt <= 0 ? clamp(this.ground.rise * 0.16, 0, 0.85) * env : 0
		this.coyote = 0
		this.toeCaught = false
		this.alt = larger(this.alt, 0.001)
		this.vy = RISE * waterCut + crest
		this.gain.put(0, 0, 0)
		this.start('leap', {from: 'jump'})
		this.tell('jump', this.place, 1)
	}

	// A push at the chest, in the world: speed in metres a second, turned into motion of the parts.
	thrust(dir: Vec, power: number, side: number, height: number) {
		this.velocity.add(dir, power)
		const s = exactSin(this.yaw)
		const c = exactCos(this.yaw)
		const x = dir.x * c - dir.z * s
		const z = dir.x * s + dir.z * c
		this.bearing.kicks.place.x += x * power * 0.6
		this.bearing.kicks.place.z += z * power * 0.6
		this.bearing.kicks.place.y -= power * 0.22
		this.bearing.kicks.hips.y += z * power * 1.3
		this.bearing.kicks.hips.z -= x * power * 1.3
		this.bearing.kicks.chest.y += z * power * 4.2 * larger(0.2, height)
		this.bearing.kicks.chest.z -= x * power * 4
		this.bearing.kicks.chest.x += side * power * 3.6
		this.bearing.kicks.hips.x += side * power * 1.6
		this.bearing.kicks.head.y -= z * power * 3.6
		this.bearing.kicks.head.z += x * power * 3.4
		this.bearing.kicks.head.x += side * power * 4
		this.blade.spin.y += side * power * 1.6
		this.blade.spin.x += dir.z * power * 0.8
		this.blade.spin.z -= dir.x * power * 0.8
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

	step(dt: number, elapsed = dt, clock = this.clock) {
		this.clock = clock
		this.blade.remember()
		this.time += dt
		if (dt <= 0) return
		const combat: boolean = this.inCombat
		this.envBlend += ((combat ? 0 : 1) - this.envBlend) * (1 - exactExp(-dt * (combat ? 20 : 6)))
		if (this.envBlend < 0.002) this.envBlend = 0
		else if (this.envBlend > 0.998) this.envBlend = 1
		this.sampleEnv()
		this.breath += this.dead ? 0 : dt * (1.75 + this.feet.gone * 2.2 + this.tired * 3)
		this.slack = this.dead ? smaller(1, this.slack + dt * 2) : 0
		if (this.hook.dragged) {
			this.hook.drag(dt)
			return
		}
		// Nothing of it moves by itself any more once settled on the ground.
		if (this.dead && this.act.t >= this.act.def.rest && this.settled()) {
			this.velocity.put(0, 0, 0)
			this.gain.put(0, 0, 0)
			this.act.t += dt
			this.ground.carryStill()
			this.ground.shore(elapsed)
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
		const speed = exactHypot(this.want.x, this.want.z)
		const to = exactAtan2(this.want.x, this.want.z)
		if (speed < 0.3 || this.act.on || this.alt > 0) {
			this.turned = 0
			this.same = 0
			this.whirl = 0
			if (speed >= 0.3) this.heed = to
			this.rooted *= exactExp(-dt * 12)
			return
		}
		const by = wrap(to - this.heed)
		this.heed = to
		this.same += dt
		if (Math.abs(by) > 0.02) {
			if (this.same > 0.075 || by * this.turned < 0) {
				this.turned = 0
				this.spin = 0
			}
			const share = this.turned === 0 ? 1 : smaller(1, this.same * 9)
			this.spin += (by / larger(this.same, dt) - this.spin) * share
			this.turned += by
			this.same = 0
		} else if (this.same > 0.075) {
			this.turned = 0
		}
		const rounds = Math.abs(this.spin) / (2 * Math.PI)
		const on = smooth(Math.abs(this.turned), 3.3, 4.2)
		this.whirl = on * smooth(rounds, 0.5, 0.8)
		this.rooted += (on * smooth(rounds, 1.25, 1.55) - this.rooted) * (1 - exactExp(-dt * (on > 0 ? 10 : 25)))
		const share = 1 - exactExp(-dt * 14)
		this.swayX += (exactSin(to - this.yaw) - this.swayX) * share
		this.swayZ += (exactCos(to - this.yaw) - this.swayZ) * share
		if (this.whirl > 0) {
			const rest = (1 - this.whirl) * (1 - this.whirl)
			this.want.x *= rest
			this.want.z *= rest
		}
	}

	private surfacePull(velLen: number, wayLen: number, state: {readonly against: boolean}) {
		if (this.kind.foe || this.act.on || this.alt > 0 || this.envBlend <= 0) return
		this.pull *= 1 - this.envBlend * (0.13 * this.snow + 0.08 * this.marsh)
		const stopping = velLen > 1.2 && wayLen < 0.3
		if (this.slickness > 0 && (state.against || stopping)) {
			this.pull *= 1 - 0.15 * this.slickness * this.envBlend
			return
		}
		const dryStone = this.surface === 'stone' && this.wetness < 0.25 && this.waterDepth <= 0.04
		if (!state.against && velLen < 3.5 && wayLen > 1 && dryStone) {
			this.pull *= 1 + 0.22 * this.envBlend
			this.slowness = lerp(0.018, 0.014, this.envBlend)
		}
	}

	private preVaultSpeed() {
		const wishLen = exactHypot(this.want.x, this.want.z)
		if (wishLen <= 0.1) return 0
		const along = (this.velocity.x * this.want.x + this.velocity.z * this.want.z) / wishLen
		return larger(0, along)
	}

	// The whole mass over the ground.
	travel(dt: number) {
		this.ground.carry()
		this.mull(dt)
		const act: Act = this.act
		this.began.set(this.place)
		this.contact.steer(dt)
		this.goal.set(this.contact.way)
		// A weight that is already on its way is turned round, not swapped.
		const velLen = exactHypot(this.velocity.x, this.velocity.z)
		const wayLen = exactHypot(this.contact.way.x, this.contact.way.z)
		const against = this.velocity.x * this.contact.way.x + this.velocity.z * this.contact.way.z < 0.7 * velLen * wayLen
		const walks = this.kind.glides ? 34 : 60
		const turns = this.kind.runs ? lerp(60, 7, this.tired) : walks
		this.pull = !act.on && (against || this.whirl > 0) ? turns : 90
		this.slowness = 0.018
		this.surfacePull(velLen, wayLen, {against})
		if (act.on) this.drive(act, dt)
		if (act.hurled) this.pull = larger(this.pull, 6 * (exactHypot(this.velocity.x, this.velocity.z) - 3))
		this.dashOn(act, dt)
		this.fly(dt)
		const ax = (this.goal.x - this.velocity.x) / this.slowness
		const az = (this.goal.z - this.velocity.z) / this.slowness
		const wanted = exactHypot(ax, az)
		const cap = smaller(this.pull, wanted) / (wanted === 0 ? 1 : wanted)
		const jx = ax * cap - this.gain.x
		const jz = az * cap - this.gain.z
		const jolt = exactHypot(jx, jz)
		const share = smaller(1, ((act.on ? 2600 : 6000) * dt) / (jolt === 0 ? 1 : jolt))
		this.gain.x += jx * share
		this.gain.z += jz * share
		this.velocity.x += this.gain.x * dt
		this.velocity.z += this.gain.z * dt
		const preSpeed = this.kind.foe || act.on ? 0 : this.preVaultSpeed()
		this.place.x += (this.velocity.x + this.apart.x + this.ground.slipX) * dt
		this.place.z += (this.velocity.z + this.apart.z + this.ground.slipZ) * dt
		if (this.act.def.lying && this.alt <= 0) this.ground.fallRoom(dt)
		this.contact.block(dt)
		this.ground.walk(dt, this.began, preSpeed)
		// What trunk and feet feel of it is slower than the ground's own pull.
		const late = 1 - exactExp(-dt * 17)
		this.felt.x += (this.gain.x - this.felt.x) * late
		this.felt.z += (this.gain.z - this.felt.z) * late
		this.turnHips(act, dt)
		this.turn(act, dt)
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

	private steerPull(act: Act) {
		if (act.def.steer) {
			const apex =
				!this.kind.foe && act.name === 'leap' && this.holdingJump ? 1 - smooth(Math.abs(this.vy), 0.2, 1.8) : 0
			this.pull = act.name === 'leap' && act.t <= 1 / HZ ? 0 : lerp(26, 32, apex)
		} else if (act.winds) {
			this.pull = 22
		} else if (act.roams) {
			this.pull = 60
		} else {
			this.brake(act)
		}
	}

	// The clock of the move, and the speed it asks for.
	private drive(act: Act, dt: number) {
		const catches = act.heavy && act.let && act.t < act.def.hold
		act.pass(dt * act.pace * (catches ? 3 : 1), dt)
		// Let go of while he still turns: the turn first.
		if (act.leaves && this.faces && Math.abs(wrap(this.face - this.yaw)) > 0.12) act.wound()
		this.steerPull(act)
		if (act.lunges && act.t > act.def.lunge.from) this.lunge(act, act.pace, dt)
		if (act.kneels && !act.halt && this.alt <= 0) this.contact.inwards(dt)
		if (act.t >= act.def.dur && !this.dead) this.stop()
	}

	private brake(act: Act) {
		this.goal.put(0, 0, 0)
		if (act.kneels && act.halt) {
			this.pull = 14
		} else if (act.def.brake > 0) {
			this.pull = act.def.brake * lerp(1, 0.5, this.tired)
		} else if (act.def.grip > 0) {
			this.pull = act.def.grip
		} else if (act.def.lunge.to > 0 && act.t > act.def.lunge.to) {
			this.pull = 30
			this.slowness = 0.05
		} else {
			this.pull = 9
		}
	}

	// A bell of speed.
	private lunge(act: Act, rate: number, dt: number) {
		const u = (act.t - act.def.lunge.from) / (act.def.lunge.to - act.def.lunge.from)
		const speed = act.def.lunge.flat
			? ((act.def.lunge.far * act.reach) / (act.def.lunge.to - act.def.lunge.from) / 0.755) *
				smaller(smaller(1, (act.t - act.def.lunge.from) / 0.008 + 0.4), (1 - u) / 0.5 + 0.06)
			: ((act.def.lunge.far * act.reach) / (act.def.lunge.to - act.def.lunge.from)) *
				(1 - exactCos(2 * Math.PI * u)) *
				rate
		const angle = (act.def.snap && this.faces ? this.face : this.yaw) + act.dir
		const drag = act.def.dash && !this.kind.foe ? 0.32 * smooth(this.waterDepth - this.alt, 0, 0.8) * this.envBlend : 0
		this.goal.x += exactSin(angle) * speed * (1 - drag)
		this.goal.z += exactCos(angle) * speed * (1 - drag)
		this.pull = 90
		this.slowness = 0.016
		if (act.def.snap) {
			this.gain.x = clamp((this.goal.x - this.velocity.x) / dt, -90, 90)
			this.gain.z = clamp((this.goal.z - this.velocity.z) / dt, -90, 90)
			this.velocity.x = this.goal.x - this.gain.x * dt
			this.velocity.z = this.goal.z - this.gain.z * dt
		}
		if (act.def.lunge.flat) {
			this.velocity.x = this.goal.x
			this.velocity.z = this.goal.z
			this.gain.x = 0
			this.gain.z = 0
		}
	}

	private dashOn(act: Act, dt: number) {
		const dashes = act.def.dash && act.t < act.def.lunge.to
		this.dash += ((dashes ? 1 : 0) - this.dash) * (1 - exactExp(-dt * 45))
		if (!act.def.dash || dashes || act.halt) return
		act.stand()
		const share = exactHypot(this.contact.way.x, this.contact.way.z) > 0.3 ? 1 : 0
		this.velocity.x = this.contact.way.x * share
		this.velocity.z = this.contact.way.z * share
		this.gain.x = 0
		this.gain.z = 0
		this.tell('dashend', this.place, 1)
	}

	// The hips turn towards where it goes, up to where the back allows; going back they turn the other way.
	private turnHips(act: Act, dt: number) {
		const speed = exactHypot(this.velocity.x, this.velocity.z)
		const goes = speed > 0.2 && !act.on ? wrap(exactAtan2(this.velocity.x, this.velocity.z) - this.yaw) : 0
		const angle = act.def.dash ? act.dir : goes
		this.backs = Math.abs(angle) > (this.backs ? 1.65 : 1.95)
		const to =
			clamp(this.backs ? wrap(angle + Math.PI) : angle, -1.02, 1.02) * (act.def.dash ? 1 : smooth(speed, 0.5, 2))
		const stiff = act.def.dash ? 38 : 17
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
		return exactAtan2(this.goal.x * 0.55 + this.velocity.x, this.goal.z * 0.55 + this.velocity.z)
	}

	// How far his way is from where he faces.
	private keen() {
		if (exactHypot(this.goal.x, this.goal.z) <= 0.3) return 0
		return clamp(wrap(exactAtan2(this.contact.way.x, this.contact.way.z) - this.yaw), -1, 1)
	}

	// Turning on the spot as fast as the stick goes round.
	private spun(free: number) {
		return lerp(free, Math.sign(this.spin) * smaller(Math.abs(this.spin), PIVOT) * (1 - this.rooted), this.whirl)
	}

	private turn(act: Act, dt: number) {
		const off = wrap(this.facing(act) - this.yaw)
		const eager = act.on || this.faces ? 0 : this.keen()
		this.eager += (eager - this.eager) * (1 - exactExp(-dt * 11))
		const stiff = act.on && !act.heavy ? act.def.turn : 26
		const most = act.on ? act.swiftest : 17
		const free = clamp(off * stiff * 0.55, -most, most)
		const aim = this.whirl > 0 && !this.faces ? this.spun(free) : free
		const strong = act.on && stiff < 20 ? 170 : 420
		this.yawSpeed += clamp((aim - this.yawSpeed) * stiff * 2.4, -strong, strong) * dt
		if (!act.on && this.alt <= 0 && !this.kind.glides) this.waitForFeet(dt)
		if (act.t > act.def.spin.from && act.t < act.def.spin.to) this.yawSpeed = roundSpeed(act)
		this.yaw += this.yawSpeed * dt
	}

	// Hips turn no further over a foot that stands than a leg can: the foot goes first, at once, then they follow.
	private waitForFeet(dt: number) {
		const speed = this.yawSpeed + this.twistSpeed
		const to = Math.sign(speed)
		Array.reduce(this.feet.pair, !this.feet.left.down || !this.feet.right.down, (up, foot) => {
			if (!foot.down) return up
			const turned = wrap(foot.yaw - this.hipYaw) * foot.side
			// How much further the hips may turn before this foot has to.
			const left = to * foot.side > 0 ? turned + 0.45 : 0.92 - turned
			const open = this.yaw + this.twist + foot.splay() * (this.feet.mode === 'go' ? 0.4 : 1) - foot.yaw
			const due = left < 0.3 && !up && Math.abs(speed) > 0.5 && Math.abs(wrap(open)) > 0.25
			if (due) {
				// A foot just planted at the old stance angle would step back to
				// exactly the same spot and keep the hips pinned indefinitely.
				const other = foot === this.feet.left ? this.feet.right : this.feet.left
				if (
					this.feet.mode === 'stand' &&
					foot.since < 0.1 &&
					other.since > 0.5 &&
					Math.abs(wrap(this.base + foot.splay() - foot.yaw)) < 0.035
				) {
					this.base = this.yaw
				}
				foot.ask()
			}
			const room = larger(0, left - 0.03) / dt
			if (Math.abs(speed) > room) {
				this.yawSpeed *= room / Math.abs(speed)
				this.twistSpeed *= room / Math.abs(speed)
			}
			return up || due
		})
	}

	// The cut out of a jump: held in the air, then straight down with it.
	private plunge(dt: number) {
		// A cut can launch a dive but cannot brake a fall or hold it at 15 m/s.
		if (this.vy < -15 || (this.vy < -9 && this.alt > 5)) this.vy -= this.gravity() * dt
		else if (this.vy >= -9 && this.act.t < this.act.def.falls) this.vy += (1.2 - this.vy) * (1 - exactExp(-dt * 30))
		else this.vy = -15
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

	private gravity() {
		return 20 + 90 * smooth(-this.vy, 10, 14)
	}

	private airGravity(dt: number, options: {readonly climbing: boolean}) {
		if (options.climbing && this.act.t < 0.98) {
			this.vy = this.climbSpeed()
			return
		}
		if (options.climbing && this.act.t < 1.48 && this.alt > 0.5) {
			this.vy = 0.02
			return
		}
		if (this.act.def.dash && this.act.t < this.act.def.lunge.to && this.vy > -9) {
			this.vy = 0
			return
		}
		if (this.act.def.falls > 0) {
			this.plunge(dt)
			return
		}
		if (this.act.from === 'jump' && !this.toeCaught) {
			// Variable apex hang when holding jump near peak; snappy short-hop cut when released early while rising.
			const shortCut = !this.holdingJump && this.vy > 0.8 ? 1.85 : 1
			const apexHang = this.holdingJump ? lerp(1, 0.58, 1 - smooth(Math.abs(this.vy), 0.2, 1.8)) : 1
			this.vy -= (20 * shortCut * apexHang + 90 * smooth(-this.vy, 10, 14)) * dt
			return
		}
		// Keep the ordinary arc through a hard landing. In a long drop, catch up
		// with receding ground instead of floating just above a steep slope.
		this.vy -= this.gravity() * dt
	}

	private fly(dt: number) {
		const climbing = this.act.name === 'clamber'
		if (climbing && this.act.t >= 0.17 && !this.act.halt) {
			this.act.stand()
			this.alt = 0.001
			this.tell('jump', this.place, 1)
		}
		if (this.alt <= 0) {
			this.coyote = 0
			return
		}
		this.coyote = larger(0, this.coyote - dt)
		this.airGravity(dt, {climbing})
		// Displaced water lifts a rising boot and brakes a descending one.
		if (!climbing && !this.kind.foe && !this.act.def.dash && this.act.def.falls === 0 && this.alt < this.waterDepth) {
			const immersed = smooth(this.waterDepth - this.alt, 0, 0.7) * this.envBlend
			this.vy += (8 - 3 * smaller(0, this.vy)) * immersed * dt
		}
		const room = this.land.roof(this.place.x, this.place.z, this.place.y + this.alt) - this.place.y - 1.95 * this.k
		this.alt += this.vy * dt
		if (this.vy > 0 && this.alt > room) {
			this.alt = larger(0, room)
			this.vy = 0
		}
		if (this.alt <= 0) this.touchdown()
	}

	private hardLandingLimit() {
		return HARD + (!this.kind.foe && (this.surface === 'sand' || this.surface === 'earth') ? 1.5 * this.envBlend : 0)
	}

	private finishTouchdown(act: Act, speed: number) {
		if (speed > this.hardLandingLimit() && act.def.falls === 0 && !this.dead && !act.def.lying) {
			const rolls = !this.kind.foe && this.rollBuffered
			this.start('thud')
			this.velocity.x *= rolls ? 0.85 : 0.25
			this.velocity.z *= rolls ? 0.85 : 0.25
			return
		}
		this.rollBuffered = false
		if (act.name === 'leap' || act.name === 'clamber') {
			this.stop()
		} else if (act.def.falls > 0) {
			this.velocity.x *= 0.2
			this.velocity.z *= 0.2
		}
	}

	touchdown() {
		if (this.hook.waits) {
			this.alt = 0
			this.vy = 0
			return
		}
		const act: Act = this.act
		const speed = -this.vy
		this.alt = 0
		this.vy = 0
		this.coyote = 0
		this.toeCaught = false
		this.bearing.liftSpeed -= smaller(2.4, speed * 0.2)
		this.feet.land()
		if (!this.kind.foe || (speed > 3 && !this.kind.glides)) this.tell('land', this.place, speed / RISE)
		if (!this.kind.foe && !this.dead && this.impact(speed)) {
			this.rollBuffered = false
			return
		}
		this.finishTouchdown(act, speed)
		if (this.act.flies) this.stop()
	}

	// Moved out of something in the same step: planted feet stay, the legs follow.
	shove(x: number, z: number, share: number) {
		if (x === 0 && z === 0) return
		const dy = this.dead ? this.ground.rail.x * x + this.ground.rail.z * z : 0
		const by = this.goal.put(x, dy, z)
		this.place.add(by, share)
		for (const bone of this.rig.upperBones) bone.at.add(by)
		for (const arm of this.rig.arms) {
			arm.grip.add(by)
			arm.shoulder.add(by)
		}
		this.blade.shove(by)
		this.feet.shove(by)
		this.rig.solid()
	}

	// A head under a roof ends the jump.
	duck(by: number) {
		const down = smaller(by, this.alt)
		this.alt -= down
		this.vy = smaller(this.vy, 0)
		for (const bone of this.rig.bones) bone.at.y -= down
		for (const place of this.blade.places()) place.y -= down
		for (const arm of this.rig.arms) {
			arm.grip.y -= down
			arm.shoulder.y -= down
		}
		for (const foot of this.feet.pair) {
			foot.ankle.y = larger(foot.ankle.y - down, this.place.y + this.rig.build.ankle)
			foot.leg.stand(this.rig, foot)
		}
		this.rig.solid()
	}

	// What he stands on moves: all of him goes along.
	ride(by: Ride) {
		const from = this.turnedPlace.set(this.place)
		const c = exactCos(by.turn)
		const s = exactSin(by.turn)
		for (const bone of this.rig.bones) carryAlong(bone.at, from, by)
		for (const spot of [...this.blade.places(), ...this.blade.palms]) carryAlong(spot, from, by)
		for (const arm of this.rig.arms) {
			carryAlong(arm.grip, from, by)
			carryAlong(arm.shoulder, from, by)
		}
		for (const foot of this.feet.pair) {
			for (const spot of [foot.ankle, foot.ball, foot.from, foot.to]) carryAlong(spot, from, by)
			foot.yaw += by.turn
			foot.toYaw += by.turn
			foot.fromYaw += by.turn
		}
		this.contact.ride(by)
		carryAlong(this.place, from, by)
		for (const speed of [this.velocity, this.gain]) {
			speed.put(speed.x * c + speed.z * s, speed.y, speed.z * c - speed.x * s)
		}
		this.yaw += by.turn
		this.base += by.turn
		if (this.faces) this.face += by.turn
		this.course += by.turn
	}

	private keepAct(tape: Tape) {
		const name = wordOf(tape, this.act.name)
		const def = Array.takeWhile(this.moves, move => move.name !== this.act.def.name).length
		const move = this.moves[tape.num(def)]
		if (tape.loads) this.act = String.isEmpty(name) ? this.idle : new Act(name, move)
		this.act.from = wordOf(tape, this.act.from)
		this.act.keep(tape)
	}

	keep(tape: Tape) {
		this.keepAct(tape)
		if (this.kind.glides) this.tear.keep(tape)
		this.alt = tape.num(this.alt)
		this.balance = tape.num(this.balance)
		this.base = tape.num(this.base)
		this.begun = tape.num(this.begun)
		this.breath = tape.num(this.breath)
		this.clock = tape.num(this.clock)
		this.coyote = tape.num(this.coyote)
		this.course = tape.num(this.course)
		this.dash = tape.num(this.dash)
		this.eager = tape.num(this.eager)
		this.envBlend = tape.num(this.envBlend)
		this.face = tape.num(this.face)
		this.heed = tape.num(this.heed)
		this.hipYaw = tape.num(this.hipYaw)
		this.lead = tape.num(this.lead)
		this.leadShare = tape.num(this.leadShare)
		this.leadSpeed = tape.num(this.leadSpeed)
		this.posture = tape.num(this.posture)
		this.pull = tape.num(this.pull)
		this.rooted = tape.num(this.rooted)
		this.same = tape.num(this.same)
		this.slack = tape.num(this.slack)
		this.slowness = tape.num(this.slowness)
		this.spin = tape.num(this.spin)
		this.swayX = tape.num(this.swayX)
		this.swayZ = tape.num(this.swayZ)
		this.time = tape.num(this.time)
		this.leaps = tape.num(this.leaps)
		this.ledge = tape.num(this.ledge)
		this.lost = tape.num(this.lost)
		this.low = tape.num(this.low)
		this.turned = tape.num(this.turned)
		this.twist = tape.num(this.twist)
		this.twistSpeed = tape.num(this.twistSpeed)
		this.vy = tape.num(this.vy)
		this.whirl = tape.num(this.whirl)
		this.yaw = tape.num(this.yaw)
		this.yawSpeed = tape.num(this.yawSpeed)
		this.backs = tape.flag({on: this.backs})
		this.guarding = tape.flag({on: this.guarding})
		this.dead = tape.flag({on: this.dead})
		this.faces = tape.flag({on: this.faces})
		this.first = tape.flag({on: this.first})
		this.ready = tape.flag({on: this.ready})
		this.rollBuffered = tape.flag({on: this.rollBuffered})
		this.sees = tape.flag({on: this.sees})
		this.toeCaught = tape.flag({on: this.toeCaught})
		for (const vec of [this.apart, this.felt, this.gain, this.goal, this.place, this.velocity, this.want]) {
			tape.vec(vec)
		}
		this.rig.keep(tape)
		this.ground.keep(tape)
		this.contact.keep(tape)
		this.feet.keep(tape)
		this.bearing.keep(tape)
		this.blade.keep(tape)
		if (tape.loads) this.sampleEnv()
	}
}

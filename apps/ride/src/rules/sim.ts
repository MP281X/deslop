// The rules, without a picture. He is closed until a blow of his gets its answer; then he is open, and the air is where it counts.
import {Array, Function, MutableHashSet, MutableRef, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {boxPoint, cut, push, segBox, segSeg, whip} from './hits.ts'
import type {BladeEdge, Capsule, OrientedBox} from './hits.ts'
import {add, clamp, damp, fx, fz, hyp2, len, lerp, mul, rng, rx, rz, sub, unit, wrap} from './math.ts'
import type {Vec3} from './math.ts'
import {MOVE, dive, force, fresh, jump, landed, lay, rise, steer, tick, touch, wallJump} from './move.ts'
import type {MoveBody, MoveState} from './move.ts'
import {MOVES} from './moves.ts'
import type {ActionKind, MoveSpec} from './moves.ts'
import {
	HL,
	HT,
	HW,
	LIT,
	blade,
	bonesBoss,
	capsule,
	partAt,
	poseBoss,
	posePerson,
	reachArm,
	shapes,
	shieldBox
} from './pose.ts'
import type {BossBones, BossPose, PersonPose, PosedBoss, PosedPerson} from './pose.ts'
import {depth, escape, solid} from './solid.ts'
import type {Things} from './solid.ts'

import type {BlowKind, BlowSpec, BossSpec, BossState, BossTrick} from '#bosses/boss.ts'
import {DOORMAN} from '#bosses/doorman.ts'
import type {EnemySpec} from '#enemies/enemy.ts'
import {SHADE} from '#enemies/shade.ts'
import {EDGE, Ground, HALF} from '#places/place.ts'
import type {PlaceSpec, Stub, Tile} from '#places/place.ts'
import {TOWER} from '#places/tower.ts'
import {TileState} from '#room/shared.ts'
import type {FighterState, MoveKind, WeaponId} from '#room/shared.ts'
import {KIT, WEAPON_BY_ID} from '#weapons/list.ts'

// oxlint-disable-next-line @deslop/lint/no-barrel-module -- play.ts imports ActionKind from sim.ts
export type {ActionKind}

export const BUFFER = 0.22
export const HAND = 0.1
export const STEP = 1 / 120
export const MAX_PLAYERS = 8
// Single parry window (seconds) for thumbs, replacing the wider 280 ms prototype allowance.
export const THUMB_PARRY = 0.2
// What he can bear for 1 to 8 players so every fight lasts about the same time.
export const TOUGH = [0.42, 1.25, 1.95, 2.35, 2.9, 3.6, 3.9, 4.2] as const
export const HELPED = 0.5

const HelpKindSchema = Schema.Literals([
	'crash',
	'fin',
	'hand',
	'knee',
	'parry',
	'ramp',
	'spin',
	'spring',
	'trip',
	'yank'
])
export type HelpKind = typeof HelpKindSchema.Type
// How long he is helpless by what happened, and how many hits before he is back.
export const HELP: Readonly<Record<HelpKind, {readonly hits: number; readonly t: number}>> = {
	crash: {hits: 2, t: 1.2},
	fin: {hits: 99, t: 0.8},
	hand: {hits: 2, t: 0.9},
	knee: {hits: 1, t: 2},
	parry: {hits: 1, t: 0.7},
	ramp: {hits: 2, t: 1.2},
	spin: {hits: 2, t: 0.8},
	spring: {hits: 2, t: 0.8},
	trip: {hits: 2, t: 1},
	yank: {hits: 2, t: 0.9}
}

// SHARE: max fraction of the fight he may be helpless; APART: minimum seconds between two broken guards.
export const FINISH = 300
export const SHARE = 0.135
export const APART = 12
export const GUARD = {air: 0.07, back: 0.3, big: 0.09, cash: 0.035, light: 0.03, own: 0.2, parry: 0.34} as const

const Vec3Schema = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const GotSlotSchema = Schema.Literals(['weapon', 0, 1])
type GotSlot = typeof GotSlotSchema.Type
const SkillSlotSchema = Schema.Literals([0, 1])
type SkillSlot = typeof SkillSlotSchema.Type
const JumpFromSchema = Schema.Literals(['', 'back', 'slide'])
type JumpFrom = typeof JumpFromSchema.Type
const NetAuthoritySchema = Schema.Literals(['client', 'local', 'server'])
export type NetAuthority = typeof NetAuthoritySchema.Type

export type SimNotice = typeof SimNotice.Type
export const SimNotice = Schema.TaggedUnion({
	Again: {},
	BossEvent: {by: Schema.Option(Schema.Int), event: Schema.String, how: Schema.String},
	Cash: {at: Vec3Schema, fighterId: Schema.Int, n: Schema.Int, sum: Schema.Int},
	Clang: {at: Vec3Schema, dir: Vec3Schema, fighterId: Schema.Int, part: Schema.String},
	Clean: {fighterId: Schema.Int, over: Schema.Boolean},
	Friend: {at: Vec3Schema, fighterId: Schema.Int, targetId: Schema.Int},
	Ground: {id: Schema.Int, state: TileState},
	Hit: {
		air: Schema.Boolean,
		at: Vec3Schema,
		dir: Vec3Schema,
		fighterId: Schema.Int,
		foe: Schema.Boolean,
		part: Schema.String,
		targetId: Schema.Int,
		w: Schema.Finite
	},
	Hop: {at: Vec3Schema, fighterId: Schema.Int, k: Schema.String},
	Hurt: {
		at: Vec3Schema,
		down: Schema.Boolean,
		fighterId: Schema.Int,
		fromX: Schema.Finite,
		fromZ: Schema.Finite,
		k: Schema.Finite,
		nudge: Schema.Boolean
	},
	Knock: {downedId: Schema.Int, fighterId: Schema.Int},
	Parry: {at: Vec3Schema, fighterId: Schema.Int},
	Pass: {at: Vec3Schema, fighterId: Schema.Int},
	Pull: {fighterId: Schema.Int, targetId: Schema.Int},
	Raised: {fighterId: Schema.Int, returned: Schema.Boolean},
	Rope: {fighterId: Schema.Int},
	StubBroke: {i: Schema.Int},
	Take: {fighterId: Schema.Int}
})

export function heldFor(w: number) {
	return 0.06 + 0.08 * clamp(w)
}

export function worth(n: number) {
	return 5 * 2 ** Number.min(n, 8)
}

function nonZero(value: number, fallback = 1) {
	return value === 0 ? fallback : value
}

function blowKin(k: BlowKind) {
	if (k === 'sweep' || k === 'arm' || k === 'drop') return 'low'
	if (k === 'shove' || k === 'slide') return k
	return 'down'
}

function trickForHabit(k: BlowKind, p: Fighter) {
	const habit = p.sim.habits[p.id]?.[blowKin(k)]
	if (Predicate.isUndefined(habit) || habit.n < 3) return Option.none<BossTrick>()
	habit.n = 0
	if (habit.a === 'left' || habit.a === 'right') {
		return Option.some<BossTrick>({kind: 'side', side: habit.a === 'right' ? 1 : -1})
	}
	if (habit.a === 'rope') return Option.some<BossTrick>({kind: 'quick', side: 1})
	return Option.some<BossTrick>({kind: 'late', side: -1})
}

function createStats() {
	return {
		best: Array.makeBy(MAX_PLAYERS, Function.constant(0)),
		blows: 0,
		cash: [],
		clang: 0,
		dealt: Array.makeBy(MAX_PLAYERS, Function.constant(0)),
		friend: 0,
		hurt: Array.makeBy(MAX_PLAYERS, Function.constant(0)),
		opens: 0,
		parry: 0
	} satisfies SimStats
}

function buildSimConfig(options: SimOptions) {
	return {
		boss: options.boss ?? DOORMAN,
		drill: options.drill ?? false,
		enemy: options.enemy ?? SHADE,
		equal: options.equal ?? false,
		friends: options.friends ?? 2,
		learn: options.learn ?? false,
		longest: Option.fromNullishOr(options.longest),
		love: options.love ?? 1.9,
		more: options.more ?? 0.19,
		only: Option.fromNullishOr(options.only),
		place: options.place ?? TOWER,
		seed: options.seed ?? 1,
		tough: Option.fromNullishOr(options.tough),
		wary: options.wary ?? 0.55
	}
}

function parryLimit(p: Fighter) {
	return p.thumb ? Number.max(p.w.parry, THUMB_PARRY) : p.w.parry
}

function isCalm(p: Fighter) {
	return p.calm > (p.thumb ? 0.28 : 0.4)
}

function canParryBlow(b: Doorman, k: BlowKind, p: Fighter) {
	const parryMove = Option.contains(p.k, 'l1') || (p.thumb && Option.contains(p.k, 'l2'))
	return (
		p.s === 'move' &&
		parryMove &&
		p.t < parryLimit(p) &&
		isCalm(p) &&
		k !== 'slide' &&
		Math.abs(wrap(Math.atan2(b.x - p.x, b.z - p.z) - p.yaw)) < (p.w.wide ? 2.6 : 1.3)
	)
}

function testBlowSweep(b: Doorman, k: BlowKind, target: Capsule, pad: number) {
	if (k === 'jab' || k === 'arm' || k === 'hook') {
		const from = reachArm(b.was)
		const to = reachArm(b.bones)
		return {arm: true, from, hit: whip(from, to, target, pad), to}
	}
	return {arm: false, from: b.was.door, hit: push(b.was.door, b.bones.door, target, pad), to: b.bones.door}
}

export type FighterInput = {
	readonly brace: boolean
	readonly hold: boolean
	readonly mx: number
	readonly mz: number
	readonly press: readonly ActionKind[]
	readonly run: boolean
}

export const IDLE_INPUT: FighterInput = {brace: false, hold: false, mx: 0, mz: 0, press: [], run: false}

export type CutMark = {
	readonly dir: Vec3
	readonly f: number
	readonly i: number
	readonly off: Vec3
	readonly part: string
	readonly yaw: number
}

export type Chain = {
	cuts: number
	fast: number
	readonly has: MutableHashSet.MutableHashSet<string>
	hasFull: boolean
	hold: number
	marks: readonly CutMark[]
	n: number
	t: number
	who: Option.Option<Fighter>
}

export function makeChain(): Chain {
	return {
		cuts: 0,
		fast: 1,
		has: MutableHashSet.empty<string>(),
		hasFull: false,
		hold: 0,
		marks: [],
		n: 0,
		t: 0,
		who: Option.none()
	}
}

export type RopeTarget = {
	readonly boss: boolean
	readonly miss: boolean
	readonly stub: Option.Option<Stub>
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- play.ts checks r.who === undefined
	readonly who?: Fighter
	x: number
	y: number
	z: number
}

export type WallRef = {readonly i: number | string; readonly x: number; readonly z: number}

export type GroundItem = {
	readonly id: number
	k: Option.Option<WeaponId>
	readonly skill: Option.Option<string>
	readonly x: number
	y: number
	readonly z: number
}

export type WeaponSwap = {
	readonly a: Vec3
	at: Option.Option<Vec3>
	done: boolean
	readonly dur: number
	readonly k: WeaponId
	t: number
	readonly to: Fighter
}

export type Ball = {
	a: Vec3
	at: Vec3
	back: boolean
	dur: number
	from: Fighter
	met: boolean
	n: number
	ok: boolean
	seen: number
	t: number
	to: Option.Option<Fighter>
}

type Spring = {
	readonly at: Vec3
	readonly box: Option.Option<OrientedBox>
	readonly k: string
	readonly r: number
	readonly who: Option.Option<Fighter>
}

export type HabitEntry = {a: string; n: number}

export type SimStats = {
	readonly best: number[]
	blows: number
	cash: readonly (readonly [number, number])[]
	clang: number
	readonly dealt: number[]
	friend: number
	readonly hurt: number[]
	opens: number
	parry: number
}

export type SimEvent = {readonly t: string; readonly v: unknown; readonly who: unknown}

export type SimOptions = {
	readonly boss?: BossSpec
	readonly drill?: boolean
	readonly enemy?: EnemySpec
	readonly equal?: boolean
	readonly friends?: number
	readonly learn?: boolean
	readonly longest?: number
	readonly love?: number
	readonly more?: number
	readonly only?: BlowKind
	readonly place?: PlaceSpec
	readonly seed?: number
	readonly tough?: number
	readonly wary?: number
}

// How somebody plays, which only their own machine knows.
export type HandInput = {
	readonly calm: number
	readonly clear: number
	readonly force: number
	readonly pace: number
	readonly thumb: boolean
	readonly tired: boolean
}

export type FighterVitalsInput = {
	readonly bruise: number
	readonly falls: number
	readonly pieces: number
	readonly skills: readonly [Option.Option<string>, Option.Option<string>]
	readonly weapon: WeaponId
}

export type FighterSyncMark = FighterVitalsInput & {
	readonly airDodge: boolean
	readonly dx: number
	readonly dz: number
	readonly hop: number
	readonly inChain: boolean
	readonly inv: number
	readonly k: Option.Option<MoveKind>
	readonly mx: number
	readonly mz: number
	readonly n: number
	readonly rope: Option.Option<{
		readonly boss: boolean
		readonly miss: boolean
		readonly x: number
		readonly y: number
		readonly z: number
	}>
	readonly s: FighterState
	readonly sprint: boolean
	readonly t: number
	readonly vx: number
	readonly vy: number
	readonly vz: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export type BossSyncMark = {
	readonly anger: number
	readonly base: number
	readonly blowDur: number
	readonly blowId: number
	readonly blowTell: number
	readonly dmg: number
	readonly face: number
	readonly fl: number
	readonly flPart: string
	readonly flinch: number
	readonly guard: number
	readonly how: string
	readonly i: number
	readonly k: Option.Option<BlowKind>
	readonly kx: number
	readonly kz: number
	readonly left: number
	readonly lesson: number
	readonly open: number
	readonly openT: number
	readonly s: BossState
	readonly spare: number
	readonly t: number
	readonly tgt: Option.Option<number>
	readonly trickKind: Option.Option<BossTrick['kind']>
	readonly trickSide: number
	readonly vx: number
	readonly vy: number
	readonly vz: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export type FoeSyncMark = {
	readonly backWait: number
	readonly pieces: number
	readonly s: FighterState
	readonly t: number
	readonly vx: number
	readonly vy: number
	readonly vz: number
	readonly wind: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export type WatchCut = (p: Fighter, a: BladeEdge, b: BladeEdge) => void
export type WatchBlow = (
	p: Fighter,
	a: OrientedBox | readonly Capsule[],
	b: OrientedBox | readonly Capsule[],
	c: Capsule,
	at: Option.Option<Vec3>,
	arm: boolean
) => void

export type BlowCheckFn = (boss: Doorman, person: Fighter, at: Vec3, isRing: boolean) => boolean

export class Fighter implements PosedPerson, MoveBody {
	readonly foe: boolean = false
	readonly home: readonly [number, number]
	readonly id: number
	readonly sim: Sim
	// Fought on somebody else's machine, which says itself what this one's blade touches.
	isAway = false
	act: Option.Option<{readonly a: ActionKind; readonly t: number; readonly y: number}> = Option.none()
	aim: Option.Option<readonly [number, number]> = Option.none()
	air = 0
	air0 = false
	airDodge = false
	airNext: Option.Option<MoveKind> = Option.none()
	any = 9
	back = false
	bruise = 0
	buf: Option.Option<ActionKind> = Option.none()
	bufT = 0
	bump = 0
	calm = 9
	clear = 9
	cutBy: number | string = ''
	cutBy2: number | string = ''
	done = false
	dx = 0
	dz = 1
	eye: Option.Option<number> = Option.none()
	falls = 0
	fast = 0.05
	firstMove: Option.Option<MoveKind> = Option.none()
	foot = 0
	force = 1
	goal: Option.Option<string> = Option.none()
	private got: readonly GotSlot[] = ['weapon']
	graze = false
	home2 = false
	hop = 0
	hx = 0
	hz = 0
	idle = 0
	inChain = false
	inv = 0
	k: Option.Option<MoveKind> = Option.none()
	keep = false
	last: Option.Option<BladeEdge> = Option.none()
	lastRun = 0
	long = 1.3
	m: Option.Option<MoveSpec> = Option.none()
	mix = 1
	mv: MoveState = fresh()
	mx = 0
	mz = 0
	n = 0
	onRamp = false
	pace = 1
	pieces = 3
	pose: Option.Option<PersonPose> = Option.none()
	poseKey = ''
	power = 1
	prev: Option.Option<PersonPose> = Option.none()
	raise = 0
	rb = -1
	rest = 9
	rope: Option.Option<RopeTarget> = Option.none()
	ropeWait = 0
	run = 0
	s: FighterState = 'free'
	saves = 0
	sinceDodge = 9
	sinceJump = 9
	// Two empty skill slots ready for future skills.
	skills: [Option.Option<string>, Option.Option<string>] = [Option.none(), Option.none()]
	slip = false
	sprint = false
	t = 0
	tgt: Option.Option<{readonly s: string; readonly x: number; readonly y: number; readonly z: number}> = Option.none()
	thumb = false
	tilt = 0
	tired = false
	up = false
	v0 = 12.5
	vx = 0
	vy = 0
	vz = 0
	wait = 0
	wall: Option.Option<WallRef> = Option.none()
	wallT = -9
	wantHop = 0
	weapon: WeaponId
	x: number
	y = 0
	yaw = Math.PI
	z: number

	constructor(sim: Sim, id: number, x: number, z: number) {
		this.sim = sim
		this.id = id
		this.home = [x, z]
		this.x = x
		this.z = z
		this.weapon = KIT[id % KIT.length] ?? 'blade'
		this.start()
	}

	start() {
		this.weapon = KIT[this.id % KIT.length] ?? 'blade'
		this.skills = [Option.none(), Option.none()]
		this.got = ['weapon']
		this.bruise = 0
		this.bump = 0
		this.idle = 0
		this.mv = fresh()
		this.force = 1
		this.v0 = 12.5
		this.long = this.w.long
		this.act = Option.none()
		this.saves = 0
		this.x = this.home[0]
		this.z = this.home[1]
		this.y = 0
		this.vx = 0
		this.vy = 0
		this.vz = 0
		this.yaw = Math.PI
		this.s = 'free'
		this.t = 0
		this.k = Option.none()
		this.m = Option.none()
		this.n = 0
		this.inv = 0
		this.buf = Option.none()
		this.bufT = 0
		this.tgt = Option.none()
		this.rope = Option.none()
		this.ropeWait = 0
		this.sinceDodge = 9
		this.sinceJump = 9
		this.tired = false
		this.raise = 0
		this.airDodge = false
		this.sprint = false
		this.mx = 0
		this.mz = 0
		this.pieces = 3
		this.falls = 0
		this.hop = 0
		this.wantHop = 0
		this.air = 0
		this.pose = Option.none()
		this.poseKey = ''
		this.last = Option.none()
		this.up = false
		this.rest = 9
		this.calm = 9
		this.any = 9
		this.clear = 9
		this.pace = 1
		this.firstMove = Option.none()
		this.slip = false
		this.inChain = false
		this.onRamp = false
		this.keep = false
		this.goal = Option.none()
		this.airNext = Option.none()
		this.wall = Option.none()
		this.wallT = -9
		this.cutBy = ''
		this.cutBy2 = ''
		this.rb = -1
	}

	get chain() {
		return this.sim.chain
	}

	get w() {
		return WEAPON_BY_ID[this.weapon]
	}

	hold(k: WeaponId) {
		this.weapon = k
		this.long = WEAPON_BY_ID[k].long
	}

	struck(p: Fighter, at: Vec3) {
		if (!this.foe) return
		this.nudge(p, Math.atan2(this.x - p.x, this.z - p.z), at, 0.8)
	}

	applyVitals(vitals: FighterVitalsInput) {
		this.pieces = vitals.pieces
		this.bruise = vitals.bruise
		this.falls = vitals.falls
		this.skills = [vitals.skills[0], vitals.skills[1]]
		if (this.weapon !== vitals.weapon) this.hold(vitals.weapon)
	}

	setAway(options: {readonly isAway: boolean}) {
		this.isAway = options.isAway
	}

	setThumb(options: {readonly thumb: boolean}) {
		this.thumb = options.thumb
	}

	applyHand(hand: HandInput) {
		this.calm = hand.calm
		this.clear = hand.clear
		this.force = clamp(hand.force, 0.3, 2)
		this.pace = hand.pace
		this.thumb = hand.thumb
		this.tired = hand.tired
	}

	applySelfMark(mark: FighterSyncMark) {
		this.applyVitals(mark)
		if (mark.s === 'down' && this.s !== 'down') {
			this.go('down')
			this.t = mark.t
		}
		if (mark.s !== 'down' && this.s === 'down') {
			this.go('rise')
			this.t = mark.s === 'rise' ? mark.t : 0
		}
	}

	applyRemoteMark(mark: FighterSyncMark, blend: number) {
		const dist = hyp2(mark.x - this.x, mark.z - this.z)
		if (blend >= 0.99 || dist > 3.5) {
			this.x = mark.x
			this.y = mark.y
			this.z = mark.z
			this.yaw = mark.yaw
		} else {
			this.x += (mark.x - this.x) * blend
			this.y += (mark.y - this.y) * blend
			this.z += (mark.z - this.z) * blend
			this.yaw = wrap(this.yaw + wrap(mark.yaw - this.yaw) * blend)
		}
		this.vx = mark.vx
		this.vy = mark.vy
		this.vz = mark.vz
		this.mx = mark.mx
		this.mz = mark.mz
		this.dx = mark.dx
		this.dz = mark.dz
		this.s = mark.s
		this.t = mark.t
		this.k = mark.k
		this.m = Option.map(mark.k, k => MOVES[k])
		if (this.n !== mark.n) {
			this.done = false
			this.last = Option.none()
		}
		this.n = mark.n
		this.inv = mark.inv
		this.hop = mark.hop
		this.inChain = mark.inChain
		this.airDodge = mark.airDodge
		this.sprint = mark.sprint
		this.applyVitals(mark)
		this.rope = Option.map(mark.rope, r => ({boss: r.boss, miss: r.miss, stub: Option.none(), x: r.x, y: r.y, z: r.z}))
	}

	// What somebody's own machine says of them. When they can be hurt, and whether they lie there, is said here.
	applyHumanMark(mark: FighterSyncMark) {
		// They have not heard yet that they are up again.
		if (mark.s === 'down' && this.s !== 'down') return false
		const wasState: FighterState = this.s
		const wasN: number = this.n
		const keep: FighterVitalsInput = {
			bruise: this.bruise,
			falls: this.falls,
			pieces: this.pieces,
			skills: [this.skills[0], this.skills[1]],
			weapon: this.weapon
		}
		const inv: number = this.inv
		const lain: number = this.t
		this.applyRemoteMark(mark, 1)
		this.applyVitals(keep)
		this.inv = inv
		this.x = clamp(this.x, -EDGE, EDGE)
		this.y = clamp(this.y, -EDGE, EDGE)
		this.z = clamp(this.z, -EDGE, EDGE)
		if (wasState === 'down') {
			this.s = 'down'
			this.t = lain
			this.vx = 0
			this.vz = 0
		}
		return wasState !== this.s || wasN !== this.n
	}

	resetAt(x: number, y: number, z: number) {
		this.x = x
		this.y = y
		this.z = z
		this.vx = 0
		this.vy = 0
		this.vz = 0
		this.pieces = 3
		this.s = 'free'
		this.t = 0
	}

	setStick(mx: number, mz: number) {
		this.mx = mx
		this.mz = mz
	}

	setPower(power: number) {
		this.power = power
	}

	resetIdle() {
		this.idle = 0
	}

	finishSwing() {
		this.done = true
	}

	setCutBy(key: number | string) {
		this.cutBy = key
	}

	setCutBy2(key: number | string) {
		this.cutBy2 = key
	}

	recordGraze() {
		this.graze = true
		this.vy = Number.max(this.vy, 1)
	}

	recordRaiseHit(mark: number) {
		this.rb = mark
		this.raise = Number.increment(this.raise)
		return this.raise >= this.lift
	}

	addRaise() {
		this.raise = Number.increment(this.raise)
		return this.raise >= this.lift
	}

	markClang(awayYaw: number) {
		this.done = true
		this.go('clang')
		this.vx = fx(awayYaw) * 6
		this.vz = fz(awayYaw) * 6
		if (!this.ground) this.vy = 5
	}

	applyAirCutLift(
		vy: number,
		options: {readonly clearAirDodge?: boolean; readonly hop?: number; readonly toFree?: boolean} = {}
	) {
		this.vy = options.toFree === true ? vy : Number.max(this.vy, vy)
		if (options.clearAirDodge === true) this.airDodge = false
		if (Predicate.isNotUndefined(options.hop)) this.hop = options.hop
		if (options.toFree === true) this.go('free')
	}

	applyParryState() {
		this.done = true
		this.inv = 0.6
	}

	applySpringShove(bossYaw: number, at: Vec3) {
		this.bounce('door', 10.6, at)
		this.vx = -fx(bossYaw) * 2.6
		this.vz = -fz(bossYaw) * 2.6
		this.inv = 0.5
	}

	applyCashOut(bossYaw: number, options: {readonly mended: boolean}) {
		this.yaw = bossYaw
		if (options.mended && this.pieces < 3) {
			this.pieces = Number.increment(this.pieces)
			return true
		}
		return false
	}

	clearChainFlag() {
		this.inChain = false
	}

	enterCashGround(minInv: number) {
		if (this.ground) this.go('cash')
		this.inv = Number.max(this.inv, minInv)
	}

	applyBossPush(
		awayYaw: number,
		speed: number,
		options: {readonly hurt?: boolean; readonly inv: number; readonly vy: number}
	) {
		this.vx = fx(awayYaw) * speed
		this.vz = fz(awayYaw) * speed
		this.vy = options.hurt === true ? options.vy : Number.max(this.vy, options.vy)
		if (options.hurt === true) {
			this.go('hurt')
			this.t = 0.1
			this.inv = options.inv
		} else {
			if (this.s === 'move' || this.s === 'brace') this.go('free')
			this.inv = Number.max(this.inv, options.inv)
		}
	}

	dropLastItem() {
		const last = Array.last(this.got)
		if (Option.isSome(last)) this.got = Array.dropRight(this.got, 1)
		return pipe(
			last,
			Option.orElse(() => (this.weapon === 'bare' ? Option.none() : Option.some('weapon' as const))),
			Option.flatMap(picked => {
				if (picked === 'weapon') {
					if (this.weapon === 'bare') return Option.none()
					const weapon: WeaponId = this.weapon
					this.hold('bare')
					return Option.some({k: Option.some(weapon), skill: Option.none<string>()})
				}
				const skill = this.skills[picked]
				this.skills[picked] = Option.none()
				return Option.some({k: Option.none<WeaponId>(), skill})
			})
		)
	}

	equipGroundItem(it: GroundItem) {
		if (Option.isSome(it.skill)) {
			const slot: SkillSlot = Option.isSome(this.skills[0]) ? 1 : 0
			if (Option.isSome(this.skills[slot])) return false
			this.skills[slot] = it.skill
			this.got = [...this.got, slot]
			return true
		}
		Option.map(it.k, weaponId => {
			this.hold(weaponId)
			this.got = [...Array.filter(this.got, g => g !== 'weapon'), 'weapon']
		})
		return true
	}

	setMinInv(minInv: number) {
		this.inv = Number.max(this.inv, minInv)
	}

	launchPulled(by: Fighter, vx: number, vy: number, vz: number) {
		this.rope = Option.none()
		this.go('free')
		this.vy = vy
		this.vx = vx
		this.vz = vz
		this.hop = 0.3
		this.airDodge = false
		this.slip = false
		this.link(`pulled${by.id}`, [this.x, Number.increment(this.y), this.z])
	}

	setLastBlade(edge: BladeEdge) {
		this.last = Option.some(edge)
	}

	get cracked() {
		return this.pieces === 1
	}

	get ground() {
		return this.y <= this.floor() + 0.001 && this.vy <= 0
	}

	get safe() {
		return this.s === 'dodge' && this.t < (this.tired ? 0.13 : 0.29) + (this.thumb ? 0.07 : 0)
	}

	// Hammering every button (more than five presses a second for a while): wild cuts are worth a third.
	get aimed() {
		return this.pace < 0.19 ? 0.35 : 1
	}

	// Cuts of friends that get you up: more every time.
	get lift() {
		return Number.min(12, 3 * this.falls)
	}

	// How long you lie there before you come back by yourself.
	get wait0() {
		if (this.sim.people.length === 1) return 4
		return Number.min(this.sim.people.length === 2 ? 8 : 12, (this.sim.people.length === 2 ? 4 : 5) + 2 * this.falls)
	}

	floor() {
		const stubHeight = Array.reduce(this.sim.stubs, this.sim.groundAt(this.x, this.z), (best, s) =>
			Math.abs(this.x - s.x) < s.w + 0.15 && Math.abs(this.z - s.z) < s.w + 0.15 && this.y >= s.h - 0.25
				? Number.max(best, s.h)
				: best
		)
		return Option.match(this.sim.boss.ramp(this.x, this.z), {
			onNone: () => stubHeight,
			onSome: r => (this.y >= r.y - 0.5 ? Number.max(stubHeight, r.y) : stubHeight)
		})
	}

	go(state: FighterState) {
		this.s = state
		this.t = 0
	}

	press(a: ActionKind, options: {readonly aim?: readonly [number, number]} = {}) {
		this.aim = Option.fromNullishOr(options.aim)
		this.clear = this.any
		this.any = 0
		this.pace = Number.min(1, this.pace + (Number.min(1, this.clear) - this.pace) * 0.3)
		const cutting = a === 'light' || a === 'heavy'
		if (cutting && !this.ground && !this.slip && this.shouldSlipAirCut()) {
			this.slip = true
			this.inChain = false
			this.sim.say('slip', {who: this})
		}
		if (cutting) {
			this.calm = this.rest
			this.rest = 0
		}
		this.buf = Option.some(a)
		this.bufT = this.thumb ? 0.3 : BUFFER
	}

	private shouldSlipAirCut() {
		if (this.rest < 0.2) return true
		return (
			this.s === 'move' &&
			Option.exists(this.m, Struct.get('air')) &&
			!Option.contains(this.k, 'plunge') &&
			!this.done &&
			this.t < 0.13
		)
	}

	// The thumb meant something else: a cut that has touched nothing yet is taken back.
	amend(a: ActionKind, options: {readonly aim?: readonly [number, number]} = {}) {
		if (this.s === 'move' && this.t < 0.16 && !this.done) this.go('free')
		if (Option.contains(this.buf, 'light')) this.buf = Option.none()
		this.press(a, options)
	}

	can(a: ActionKind) {
		if (this.s === 'free' || this.s === 'brace') return true
		if (a === 'jump' && this.mv.pound > 0 && this.ground) return true
		if (this.s === 'dodge') return this.canCancelDodge(a)
		if (this.s === 'rope') return this.t > 0.1 && (a === 'dodge' || this.near(2.6))
		if (this.s === 'cash') return this.t > 0.2
		if (this.s === 'move') return this.canCancelMove(a)
		if (this.s === 'hurt') return a === 'dodge' && this.t > 0.3
		return false
	}

	private canCancelDodge(a: ActionKind) {
		if (a === 'dodge') return this.t > 0.34
		if (a === 'jump') return this.t > 0.12
		return this.t > 0.22
	}

	private canCancelMove(a: ActionKind) {
		return Option.exists(this.m, m => {
			if (Option.contains(this.k, 'plunge')) return a === 'dodge' && this.t > 0.12
			if (a === 'dodge' || a === 'rope') return !Number.between(this.t, {maximum: m.on[1], minimum: m.on[0]})
			return this.t >= m.next
		})
	}

	near(r: number) {
		return this.sim.boss.alive && hyp2(this.sim.boss.x - this.x, this.sim.boss.z - this.z) - 0.8 < r
	}

	step(dt: number, input: FighterInput, options: {readonly first?: boolean} = {}) {
		this.tickTimers(dt, input, options)
		const stick = hyp2(input.mx, input.mz)
		const want = Math.atan2(input.mx, input.mz)
		if (this.s === 'down') {
			this.stepDown(dt)
		} else {
			this.stepBufferedAction(stick, want, input)
			this.stepActiveState(dt, stick, want, input)
		}
		this.stepMotion(dt)
		posePerson(this, this.sim.boss, dt, this.sim.time)
		if (this.s === 'move') this.sim.cutSwing(this)
	}

	private tickTimers(dt: number, input: FighterInput, options: {readonly first?: boolean}) {
		this.t += dt
		this.idle += dt
		this.inv -= dt
		this.bump -= dt
		this.bufT -= dt
		this.ropeWait -= dt
		this.hop -= dt
		this.wantHop -= dt
		this.sinceDodge += dt
		this.sinceJump += dt
		tick(this, dt, this.ground)
		this.rest += dt
		this.any += dt
		this.mx = input.mx
		this.mz = input.mz
		if (options.first === true) {
			for (const a of input.press) this.press(a)
		}
	}

	private stepDown(dt: number) {
		this.vx = damp(this.vx, 0, 8, dt)
		this.vz = damp(this.vz, 0, 8, dt)
		this.buf = Option.none()
		if (
			this.t > this.wait0 &&
			!this.sim.lost &&
			!this.sim.won &&
			(this.sim.people.length < 3 || Array.some(this.sim.people, p => p.s !== 'down')) &&
			this.sim.authority !== 'client'
		) {
			this.returnFromAbove()
		}
	}

	private stepBufferedAction(stick: number, want: number, input: FighterInput) {
		Option.map(this.buf, buffered => {
			if (this.bufT <= 0 || !this.can(buffered)) return
			Option.match(this.aim, {
				onNone: () => {
					this.doAction(buffered, stick, want, input)
				},
				onSome: aimVec => {
					this.mx = aimVec[0]
					this.mz = aimVec[1]
					this.doAction(buffered, 1, Math.atan2(aimVec[0], aimVec[1]), {...input, mx: aimVec[0], mz: aimVec[1]})
				}
			})
			this.aim = Option.none()
		})
	}

	private stepActiveState(dt: number, stick: number, want: number, input: FighterInput) {
		if (this.s === 'free') {
			this.stepFree(dt, stick, want, input)
		} else if (this.s === 'brace') {
			this.stepBrace(dt, input)
		} else if (this.s === 'move') {
			this.moveStep(dt)
		} else if (this.s === 'dodge') {
			this.stepDodge()
		} else if (this.s === 'rope') {
			this.ropeStep(dt)
		} else {
			this.stepRecovery(dt)
		}
	}

	private stepFree(dt: number, stick: number, want: number, input: FighterInput) {
		this.sprint = input.run && stick > 0.3
		const onGround: boolean = this.ground
		steer(this, input.mx, input.mz, this.sprint, dt, onGround)
		if (
			!onGround &&
			this.mv.wallT < 0.05 &&
			this.vy < 0 &&
			Option.exists(this.mv.wall, w => input.mx * w.nx + input.mz * w.nz < -0.3)
		) {
			this.vy = Number.max(this.vy, -MOVE.wall.slow)
		}
		this.updateFreeYaw(dt, stick, want, {onGround})
		if (!onGround && this.vy < 0) this.lean(dt)
		if (input.brace && onGround) this.go('brace')
	}

	private updateFreeYaw(dt: number, stick: number, want: number, options: {readonly onGround: boolean}) {
		if (
			(!options.onGround || this.mv.slick > 0) &&
			(this.mv.trick === 'long' || this.mv.trick === 'back' || this.mv.trick === 'dive')
		) {
			if (this.mv.trick !== 'back') this.yaw = Math.atan2(this.vx, this.vz)
			return
		}
		if (Option.isSome(this.tgt) && !this.sprint) {
			Option.map(this.tgt, target => {
				this.yaw += wrap(Math.atan2(target.x - this.x, target.z - this.z) - this.yaw) * (1 - Math.exp(-16 * dt))
			})
			return
		}
		if (stick > 0.1) {
			this.yaw += wrap(want - this.yaw) * (1 - Math.exp(-(options.onGround ? 20 : 7) * dt))
		}
	}

	private stepBrace(dt: number, input: FighterInput) {
		this.vx = damp(this.vx, input.mx * 2.5, 14, dt)
		this.vz = damp(this.vz, input.mz * 2.5, 14, dt)
		if (!input.brace && !(this.keep && input.hold)) {
			this.keep = false
			this.go('free')
		}
	}

	private stepDodge() {
		const k = clamp(this.t / 0.42)
		const v = this.v0 * (1 - k * k * (this.air0 ? 0.2 : 0.85))
		this.vx = this.dx * v
		this.vz = this.dz * v
		if (this.air0 && this.t < 0.16) this.vy = Number.max(this.vy, -0.5)
		if (this.t > 0.42) this.go('free')
	}

	private stepRecovery(dt: number) {
		if (this.s === 'rise') {
			this.vx = 0
			this.vz = 0
			if (this.t > 0.45) this.go('free')
			return
		}
		const nonHurtDrag = this.s === 'clang' ? 7 : 14
		const drag = this.s === 'hurt' ? 4.5 : nonHurtDrag
		const limit = this.s === 'cash' ? 0.46 : 0.5
		this.vx = damp(this.vx, 0, drag, dt)
		this.vz = damp(this.vz, 0, drag, dt)
		if (this.t > limit) this.go('free')
	}

	private stepMotion(dt: number) {
		const wasGround: boolean = this.ground
		if (this.s !== 'rope') {
			this.vy -= this.gravityRate() * (this.mv.trick === 'long' ? MOVE.long.g : 1) * dt
		}
		const y0: number = this.y
		const x0: number = this.x
		const z0: number = this.z
		const across = this.incline() * dt
		this.x += this.vx * across
		this.y += this.vy * dt
		this.z += this.vz * across
		this.edge(x0, z0, {wasGround})
		if (this.s !== 'down' && this.s !== 'hurt') this.feet(y0)
		this.resolveFloor({wasGround})
		if (this.ground) {
			this.air = 0
			this.airDodge = false
		} else {
			this.air += dt
		}
		this.slope()
		this.pushFromStubs()
		this.pushFromBoss()
		this.pushFromPeople(dt)
		this.x = clamp(this.x, -HALF + 0.4, HALF - 0.4)
		this.z = clamp(this.z, -HALF + 0.4, HALF - 0.4)
	}

	// How the ground rises under the feet, and what a metre of it is on the map.
	private incline() {
		const tile = this.ground && this.vy <= 0 ? Option.some(this.sim.ground.tile(this.x, this.z)) : Option.none()
		this.hx = Option.match(tile, {onNone: Function.constant(0), onSome: Struct.get('gx')})
		this.hz = Option.match(tile, {onNone: Function.constant(0), onSome: Struct.get('gz')})
		return lay(rise(this))
	}

	private gravityRate() {
		if (this.s === 'move' && Option.contains(this.k, 'plunge') && this.t > 0.1) return 60
		if (this.vy < 0) return this.chain.n > 0 ? 19 : MOVE.down
		return MOVE.up
	}

	private resolveFloor(options: {readonly wasGround: boolean}) {
		const floorY = this.floor()
		if (options.wasGround && this.vy <= 0 && this.s !== 'rope' && this.y - floorY < 0.35) this.y = floorY
		if (this.y <= floorY) {
			const fallVy: number = this.vy
			this.y = floorY
			if (this.vy < 0) this.vy = 0
			if (!options.wasGround) this.landed(fallVy)
		}
	}

	private pushFromStubs() {
		for (const s of this.sim.stubs) {
			const dx = this.x - s.x
			const dz = this.z - s.z
			const radius = s.w + 0.34
			if (this.y < s.h - 0.25 && Math.abs(dx) < radius && Math.abs(dz) < radius) {
				this.wall = Option.some({i: s.i, x: s.x, z: s.z})
				this.wallT = this.sim.time
				if (Math.abs(dx) > Math.abs(dz)) {
					this.x = s.x + Math.sign(dx) * radius
					touch(this, Math.sign(dx), 0, s.i)
				} else {
					this.z = s.z + Math.sign(dz) * radius
					touch(this, 0, Math.sign(dz), s.i)
				}
			}
		}
	}

	private pushFromBoss() {
		if (
			!this.sim.boss.alive ||
			this.sim.boss.y >= 0.3 ||
			this.y - this.sim.boss.base >= 3.2 ||
			this.y - this.sim.boss.base <= -1.5 ||
			this.s === 'dodge' ||
			this.s === 'rope' ||
			this.onRamp
		) {
			return
		}
		const dx = this.x - this.sim.boss.x
		const dz = this.z - this.sim.boss.z
		const dist = nonZero(hyp2(dx, dz))
		const radius = this.sim.boss.open > 0 ? 0.8 : 1
		if (dist < radius) {
			this.x += (dx / dist) * (radius - dist)
			this.z += (dz / dist) * (radius - dist)
		}
	}

	// Out of something solid; the speed into it is gone, unless a blow of yours is still on its way.
	shove(way: Vec3) {
		this.x = clamp(this.x + way[0], -HALF + 0.4, HALF - 0.4)
		this.z = clamp(this.z + way[2], -HALF + 0.4, HALF - 0.4)
		this.y = Number.max(this.y, this.sim.groundAt(this.x, this.z)) + way[1]
		if (way[1] > 0 && this.vy < 0) this.vy = 0
		const l = hyp2(way[0], way[2])
		if (l < 1e-4 || (this.s === 'move' && !this.done)) return
		const into = (this.vx * way[0] + this.vz * way[2]) / l
		if (into >= 0) return
		this.vx -= (way[0] / l) * into
		this.vz -= (way[2] / l) * into
	}

	private pushFromPeople(dt: number) {
		if (this === this.sim.me || this.s === 'down') return
		for (const p of this.sim.people) {
			if (p !== this && p.s !== 'down' && p.ground) {
				const dx = this.x - p.x
				const dz = this.z - p.z
				const dist = nonZero(hyp2(dx, dz))
				if (dist < 1.4) {
					const k = Number.min(1.4 - dist, 4 * dt)
					this.x += (dx / dist) * k
					this.z += (dz / dist) * k
				}
			}
		}
	}

	// A ledge stops you; from the air you pull yourself up onto it, and it is a wall to jump off.
	private edge(x0: number, z0: number, options: {readonly wasGround: boolean}) {
		if (this.overGround(this.x, this.z) <= 0.5) return
		const x1: number = this.x
		const z1: number = this.z
		const height = this.sim.groundAt(x1, z1)
		if (
			!options.wasGround &&
			this.overGround(x1, z1) < 1.25 &&
			this.vy < 3.5 &&
			this.mx * (x1 - x0) + this.mz * (z1 - z0) > 0 &&
			this.s !== 'hurt'
		) {
			this.y = height
			this.vy = 0
			this.hop = 0.1
			this.sim.say('ledge', {who: this})
			return
		}
		const tile = this.sim.ground.tile(x1, z1)
		this.wall = Option.some({i: `t${tile.id}`, x: x1, z: z1})
		this.wallT = this.sim.time
		if (this.overGround(x1, z0) <= 0.5) {
			this.z = z0
			touch(this, 0, nonZero(Math.sign(z0 - z1)), tile.id)
		} else if (this.overGround(x0, z1) <= 0.5) {
			this.x = x0
			touch(this, nonZero(Math.sign(x0 - x1)), 0, tile.id)
		} else {
			this.x = x0
			this.z = z0
			const overStart = this.overGround(x0, z0)
			if (overStart > 0.5 && overStart < 9 && this.sim.ground.tile(x0, z0).moving > 0) {
				this.y = this.sim.groundAt(x0, z0)
			}
		}
	}

	private overGround(x: number, z: number) {
		return this.sim.groundAt(x, z) - this.y
	}

	stand() {
		this.go('rise')
		this.inv = 1.6
		this.raise = 0
		this.pieces = 2
		this.bruise = 0
		this.sim.emitRaised(this, {returned: false})
	}

	// Nobody came: you fall from above, without your newest thing. It lies where you lay. And he takes back a piece of his colour.
	returnFromAbove() {
		this.sim.drop(this)
		const boss = this.sim.boss
		const rawAngle = Math.atan2(this.x - boss.x, this.z - boss.z)
		const rawX = boss.x + fx(rawAngle) * 7.5
		const rawZ = boss.z + fz(rawAngle) * 7.5
		const angle = Math.abs(rawX) > HALF - 2 || Math.abs(rawZ) > HALF - 2 ? Math.atan2(-boss.x, -boss.z) : rawAngle
		this.x = clamp(boss.x + fx(angle) * 7.5, -12, 12)
		this.z = clamp(boss.z + fz(angle) * 7.5, -12, 12)
		this.y = this.sim.groundAt(this.x, this.z) + 13
		this.vx = 0
		this.vz = 0
		this.vy = -6
		this.go('free')
		this.inv = 2.2
		this.pieces = 2
		this.bruise = 0
		this.raise = 0
		const heal = boss.spec.full / boss.spec.slabs / Number.max(1, this.sim.weight)
		boss.dmg = Number.max(boss.face === 2 ? boss.spec.full / 2 : 0, boss.dmg - heal)
		this.sim.emitRaised(this, {returned: true})
	}

	// Up the slammed door: at its end you fly.
	private slope() {
		const ramp = this.sim.boss.ramp(this.x, this.z)
		this.onRamp = Option.exists(ramp, r => Math.abs(this.y - r.y) < 0.2)
		Option.map(ramp, r => {
			if (!this.onRamp || this.vy >= 1 || r.s >= -HL + 0.75) return
			this.bounce('door', 8.8, r.at)
			this.vx = fx(this.sim.boss.yaw + Math.PI) * 2.2
			this.vz = fz(this.sim.boss.yaw + Math.PI) * 2.2
			this.sim.say('ramp', {who: this})
		})
	}

	landed(v: number) {
		const deep = this.s === 'move' && Option.contains(this.k, 'plunge')
		landed(this)
		if (this.isAway) {
			this.sim.say('land', {v: clamp(-v / 14), who: this})
			return
		}
		if (deep) this.mv.pound = MOVE.high.late
		if (this.tryLandingBounce()) return
		this.slip = false
		if (this.s === 'dodge' && this.air0) {
			this.mv.slick = MOVE.belly
			this.mv.trick = 'dive'
			this.go('free')
		}
		if (this.inChain) {
			this.inChain = false
			if (this.chain.cuts > 0 && !this.sim.up()) {
				this.sim.cash(this)
				return
			}
		}
		if (this.s === 'move') {
			const wasPlunge = Option.contains(this.k, 'plunge')
			this.go('free')
			if (wasPlunge) {
				this.go('clang')
				this.t = 0.2
			}
		}
		this.sim.say('land', {v: clamp(-v / 14), who: this})
	}

	private tryLandingBounce() {
		if (this.onDoor()) {
			if (this.chain.n > 0 && !this.did('door')) this.bounce('door', 7.5, [this.x, this.y, this.z])
			return true
		}
		if (this.chain.n === 0) return false
		return pipe(
			this.sim.stubs,
			Array.findFirst(
				q => Math.abs(this.x - q.x) < q.w + 0.2 && Math.abs(this.z - q.z) < q.w + 0.2 && this.y > Number.increment(q.y)
			),
			Option.exists(found => {
				if (this.did(`pillar${found.i}`)) return false
				this.bounce(`pillar${found.i}`, 8.6, [this.x, this.y, this.z])
				return true
			})
		)
	}

	onDoor() {
		return Option.exists(this.sim.boss.ramp(this.x, this.z), r => this.y <= r.y + 0.02)
	}

	private lean(dt: number) {
		if (this.chain.n === 0 && this.y - this.floor() < 2) return
		const best = Array.reduce(this.sim.springs(this), {best: Option.none<Spring>(), dist: 1.9}, (acc, o) => {
			if (this.did(o.k) || o.at[1] > this.y + 0.3) return acc
			const d = hyp2(o.at[0] - this.x, o.at[2] - this.z)
			const aligned = hyp2(this.mx, this.mz) < 0.3 || (o.at[0] - this.x) * this.mx + (o.at[2] - this.z) * this.mz > -0.1
			return d < acc.dist && aligned ? {best: Option.some(o), dist: d} : acc
		}).best
		Option.map(best, target => {
			this.vx = damp(this.vx, (target.at[0] - this.x) * 5, 9, dt)
			this.vz = damp(this.vz, (target.at[2] - this.z) * 5, 9, dt)
		})
	}

	feet(y0: number) {
		// Their own machine tells of every bounce.
		if (this.isAway) return
		if (!this.canBounceWithFeet()) return
		const foot: Vec3 = [this.x, this.y + 0.3, this.z]
		for (const o of this.sim.springs(this)) {
			if (this.trySpringBounce(o, foot, y0)) return
		}
	}

	private canBounceWithFeet() {
		if (this.slip || this.vy > 0 || this.ground || this.s === 'rope') return false
		if (this.s !== 'move') return true
		const airStart = Option.exists(this.m, Struct.get('air')) && !this.done && this.t < 0.17
		return !Option.contains(this.k, 'plunge') && !airStart
	}

	private trySpringBounce(o: Spring, foot: Vec3, y0: number) {
		return Option.match(o.box, {
			onNone: () => {
				if (len(sub(foot, o.at)) >= 0.3 + o.r + HAND || y0 + 0.3 <= o.at[1]) return false
				this.bounce(o.k, 8.4, o.at)
				Option.map(o.who, stepped => {
					this.sim.say('stepped', {who: stepped})
				})
				return true
			},
			onSome: box => {
				if (boxPoint(box, foot) >= 0.3 + HAND || y0 + 0.3 <= o.at[1] - 0.2) return false
				this.bounce(o.k, 8.2, foot)
				return true
			}
		})
	}

	bounce(k: string, vy: number, at: Vec3) {
		const again = this.did(k)
		const boost = this.wantHop > 0 ? vy + 1.8 : vy
		this.vy = again ? boost * 0.72 : boost
		this.hop = 0.24
		this.wantHop = 0
		this.airDodge = false
		this.ropeWait = Number.min(this.ropeWait, 0.15)
		if (this.s !== 'free') this.go('free')
		if (!again) this.link(k, at)
		this.sim.emitHop(this, at, k, {again})
	}

	did(k: string) {
		return MutableHashSet.has(this.chain.has, `${this.id}${k}`)
	}

	link(k: string, at: Vec3, options: {readonly two?: boolean} = {}) {
		if (!this.isAway) this.inChain = !this.slip && (!this.ground || this.vy > 0)
		if (this.did(k)) return false
		MutableHashSet.add(this.chain.has, `${this.id}${k}`)
		if (this.power >= 1) this.chain.hasFull = true
		this.chain.n += options.two === true ? 2 : 1
		this.chain.who = Option.some(this)
		this.chain.t = this.sim.time
		this.sim.stats.best[this.id] = Number.max(this.sim.stats.best[this.id] ?? 0, this.chain.n)
		this.sim.say('link', {v: {at, k, n: this.chain.n}, who: this})
		return true
	}

	private doAction(a: ActionKind, stick: number, want: number, input: FighterInput) {
		this.buf = Option.none()
		if (a === 'take') {
			this.doTake(stick, want)
			return
		}
		this.act = Option.some({a, t: this.sim.time, y: stick > 0.2 ? want : this.yaw + Math.PI})
		if (a === 'dodge') {
			this.doDodge(stick, want, input)
			return
		}
		if (a === 'jump') {
			this.doJump(stick, input)
			return
		}
		if (this.slip && !this.ground) return
		if (a === 'rope') {
			this.throwRope(stick, want)
			return
		}
		if (a === 'heavy') {
			this.doHeavy()
			return
		}
		this.doLight()
	}

	private doTake(stick: number, want: number) {
		if (this.ground) this.sim.take(this, stick, want)
	}

	private doDodge(stick: number, want: number, input: FighterInput) {
		const onGround: boolean = this.ground
		if (!onGround) {
			if (this.airDodge) return
			this.airDodge = true
		}
		const y = stick > 0.2 ? want : this.yaw + Math.PI
		this.tired = this.sinceDodge < 0.62
		this.sinceDodge = 0
		this.dx = fx(y)
		this.dz = fz(y)
		this.back = stick <= 0.2
		if (!this.back && Option.isNone(this.tgt)) this.yaw = y
		this.air0 = !onGround
		this.v0 = Number.clamp(Number.increment(hyp2(this.vx, this.vz)), {maximum: MOVE.top, minimum: 12.5})
		if (this.air0) {
			this.mv.used = false
			dive(this, input.mx, input.mz)
			this.v0 = hyp2(this.vx, this.vz)
			this.dx = fx(this.yaw)
			this.dz = fz(this.yaw)
			this.back = false
		}
		this.go('dodge')
		this.sim.say('dodge', {who: this})
	}

	private doJump(stick: number, input: FighterInput) {
		const isGroundDodge = this.s === 'dodge' && !this.air0
		const dodgeKind: JumpFrom = this.back ? 'back' : 'slide'
		const from: JumpFrom = isGroundDodge ? dodgeKind : ''
		if (this.s !== 'free') this.go('free')
		if (!this.ground) {
			this.kick()
			return
		}
		const lift = Array.findFirst(
			this.sim.people,
			q => q !== this && q.s === 'brace' && hyp2(q.x - this.x, q.z - this.z) < 1.5
		)
		Option.match(lift, {
			onNone: () => {
				jump(this, input.mx, input.mz, from, this.w.jump)
			},
			onSome: q => {
				this.vy = q.weapon === 'shield' ? 12.2 : 11
				this.link(`friend${q.id}`, [q.x, q.y + 1.6, q.z])
				this.sim.say('stepped', {who: q})
				this.sim.say('tossed', {who: this})
			}
		})
		this.sinceJump = 0
		if (Option.isSome(lift) && stick > 0.2) {
			const v = Number.max(6.4, hyp2(this.vx, this.vz) * 0.9)
			this.vx = input.mx * v
			this.vz = input.mz * v
		}
		this.sim.say('jump', {v: this.mv.trick, who: this})
	}

	private doHeavy() {
		if (this.ground && this.w.wide) {
			this.go('brace')
			this.keep = true
			return
		}
		if (this.ground && this.w.vault && this.sim.boss.open <= 0) {
			this.vy = 11.8
			this.sinceJump = 0
			this.go('free')
			this.hop = 0.3
			this.vx = fx(this.yaw) * 7
			this.vz = fz(this.yaw) * 7
			this.sim.say('vault', {who: this})
			return
		}
		this.swing(this.ground ? 'rise' : 'plunge')
	}

	private doLight() {
		if (!this.ground) {
			this.swing(Option.getOrElse(this.airNext, Function.constant('air' as const)))
			return
		}
		const nextGround: MoveKind = pipe(
			this.m,
			Option.flatMap(m =>
				this.s === 'move' && Predicate.isNotUndefined(m.then) && !m.air ? Option.some(m.then) : Option.none()
			),
			Option.getOrElse(() => Option.getOrElse(this.firstMove, Function.constant('l1' as const)))
		)
		this.firstMove = Option.none()
		this.swing(nextGround)
	}

	private kick() {
		this.wantHop = 0.22
		if (this.tryWallKick()) return
		if (!this.sim.boss.alive) return
		this.trySpringKick()
	}

	private tryWallKick() {
		if (this.sim.time - this.wallT >= 0.16) return false
		return Option.exists(this.wall, wall => {
			if (!wallJump(this)) return false
			const vx: number = this.vx
			const vz: number = this.vz
			this.bounce(`pillar${wall.i}`, MOVE.wall.vy, [this.x, this.y + 0.6, this.z])
			this.vx = vx
			this.vz = vz
			this.mv.trick = 'wall'
			return true
		})
	}

	private trySpringKick() {
		const body = capsule(this)
		for (const o of this.sim.springs(this)) {
			if (
				Option.match(o.box, {
					onNone: () => segSeg(body.a, body.b, o.at, o.at)[0] - 0.3 - o.r,
					onSome: box => segBox(body.a, body.b, box)[0] - 0.3
				}) < 0.35
			) {
				const at: Vec3 = Option.isNone(o.box) ? o.at : [this.x, this.y + 0.5, this.z]
				this.bounce(o.k, 8.2, at)
				Option.map(o.who, stepped => {
					this.sim.say('stepped', {who: stepped})
				})
				return
			}
		}
	}

	// Whom this cut goes for. It moves YOU there; whether the blade touches is up to the blade.
	swing(k: MoveKind) {
		const spec = MOVES[k]
		this.force = force(this, k === 'plunge' ? 0.8 : 0.4)
		this.k = Option.some(k)
		this.m = Option.some(spec)
		this.n = Number.increment(this.n)
		this.done = false
		this.graze = false
		this.last = Option.none()
		this.go('move')
		if (spec.air && Predicate.isNotUndefined(spec.then)) this.airNext = Option.some(spec.then)
		const stick = hyp2(this.mx, this.mz)
		const aimYaw = stick > 0.2 ? Math.atan2(this.mx, this.mz) : this.yaw
		this.goal = Option.none()
		this.tilt = 0
		this.wait = 0
		if (spec.air) {
			this.swingAir(k, stick, aimYaw)
		} else {
			this.swingGround(k, spec, stick, aimYaw)
		}
		this.sim.say('swing', {v: k, who: this})
	}

	private swingAir(k: MoveKind, stick: number, aimYaw: number) {
		this.hop = 0
		this.goal = this.seek(aimYaw, 4.8, 3.6, {preferUncut: true})
		if (k === 'plunge') {
			this.vy = 3.5
			if (Option.isNone(this.goal)) {
				this.vx *= 0.4
				this.vz *= 0.4
			}
		} else if (Option.isNone(this.goal)) {
			this.vy = Number.max(this.vy, 1.2)
			if (stick > 0.2) this.yaw = aimYaw
		}
		this.home2 = Option.isSome(this.goal)
	}

	private swingGround(k: MoveKind, spec: MoveSpec, stick: number, aimYaw: number) {
		const low = this.findDownedTarget(aimYaw)
		const isRise = k === 'rise'
		const tallLimit = isRise ? 3 : 2.4
		const part =
			Option.isNone(low) && this.sim.boss.alive && this.sim.boss.s !== 'wait'
				? this.seek(aimYaw, 4.2, tallLimit, {preferUncut: isRise})
				: Option.none<string>()
		const at = this.groundSwingTarget(low, part)
		const toTarget = Option.match(at, {onNone: () => aimYaw, onSome: p => Math.atan2(p[0] - this.x, p[2] - this.z)})
		if (Option.isSome(at) && Math.abs(wrap(toTarget - aimYaw)) < 1.6) {
			this.yaw = toTarget
		} else if (stick > 0.2) {
			this.yaw = aimYaw
		}
		const dist = Option.match(at, {onNone: Function.constant(1.6), onSome: p => hyp2(p[0] - this.x, p[2] - this.z)})
		const hasPart = Option.isSome(part)
		const speed = clamp(
			(dist - (hasPart ? 0.2 + 0.7 * this.long : 1.5)) / (spec.on[0] + 0.02),
			hasPart ? -3 : Number.min(13, hyp2(this.vx, this.vz) * 0.8),
			k === 'l3' ? 8 : 13
		)
		this.vx = fx(this.yaw) * speed
		this.vz = fz(this.yaw) * speed
	}

	private findDownedTarget(aimYaw: number) {
		return Array.findLast(
			this.sim.people,
			p =>
				p !== this &&
				p.s === 'down' &&
				hyp2(p.x - this.x, p.z - this.z) < 2.6 &&
				(this.sim.boss.open <= 0 || Math.abs(wrap(Math.atan2(p.x - this.x, p.z - this.z) - aimYaw)) < 0.8)
		)
	}

	private groundSwingTarget(low: Option.Option<Fighter>, part: Option.Option<string>) {
		if (Option.isSome(low)) return Option.map(low, p => [p.x, 0, p.z] satisfies Vec3)
		if (Option.isSome(part)) return Option.map(part, name => partAt(this.sim.boss.bones, name))
		if (this.sim.boss.alive && hyp2(this.sim.boss.x - this.x, this.sim.boss.z - this.z) < 5) {
			return Option.some<Vec3>([this.sim.boss.x, 0, this.sim.boss.z])
		}
		return Option.none<Vec3>()
	}

	private offsetToPart(part: string) {
		const at = partAt(this.sim.boss.bones, part)
		const dx = at[0] - this.x
		const dz = at[2] - this.z
		return {d: hyp2(dx, dz), dx, dy: at[1] - Number.increment(this.y), dz}
	}

	private seek(aimYaw: number, far: number, tall: number, options: {readonly preferUncut: boolean}) {
		if (!this.sim.boss.alive || this.sim.boss.s === 'turn') return Option.none<string>()
		return Array.reduce(
			['head', 'arm', 'body', 'leg'] as const,
			{best: Option.none<string>(), cost: 1e9},
			(acc, part) =>
				Option.match(this.partSeekCost(part, aimYaw, far, tall, options), {
					onNone: () => acc,
					onSome: value => (value < acc.cost ? {best: Option.some(part), cost: value} : acc)
				})
		).best
	}

	private partSeekCost(
		part: string,
		aimYaw: number,
		far: number,
		tall: number,
		options: {readonly preferUncut: boolean}
	) {
		const off = this.offsetToPart(part)
		const outOfCone = off.d > 1.5 && Math.abs(wrap(Math.atan2(off.dx, off.dz) - aimYaw)) > 1.6
		if (off.d > far || Math.abs(off.dy) > tall || outOfCone) return Option.none()
		return Option.some(hyp2(off.d, off.dy) + (options.preferUncut && this.did(`cut ${part}`) ? 9 : 0))
	}

	private home3(dt: number, goal: string) {
		const off = this.offsetToPart(goal)
		const length = nonZero(hyp2(off.d, off.dy))
		const near = 0.4 + 0.7 * this.long
		if (Option.contains(this.k, 'plunge')) {
			this.vx = clamp(off.dx * 6, -9, 9)
			this.vz = clamp(off.dz * 6, -9, 9)
			if (off.d > 0.3) this.yaw = Math.atan2(off.dx, off.dz)
			return
		}
		if (off.d > 0.25) this.yaw = Math.atan2(off.dx, off.dz)
		this.tilt = clamp(Math.atan2(off.dy, Number.max(off.d, 0.1)), -1.45, 1.35)
		if (this.t > 0.035 && this.t < 0.06 && Math.abs(length - near) > 0.35 && this.wait < 0.2) {
			this.wait += dt
			this.t -= dt
		}
		const speed = clamp((length - near) / 0.04, -14, 22)
		this.vx = (off.dx / length) * speed
		this.vz = (off.dz / length) * speed
		this.vy = (off.dy / length) * speed + 0.4
	}

	private moveStep(dt: number) {
		Option.map(this.m, spec => {
			const isPlunge = Option.contains(this.k, 'plunge')
			if (spec.air && this.sim.boss.alive && this.t < (isPlunge ? 0.6 : 0.12)) {
				Option.map(this.goal, goal => {
					this.home3(dt, goal)
				})
			}
			if (isPlunge) {
				if (this.t < 0.1) this.vy = Number.max(this.vy, 1)
				return
			}
			this.stepNonPlungeMove(dt, spec)
		})
	}

	private stepNonPlungeMove(dt: number, spec: MoveSpec) {
		if (Option.contains(this.k, 'rise') && this.t >= 0.09 && this.t - dt < 0.09) {
			this.vy = 9.6 + Number.decrement(this.force) * 2
			this.sinceJump = 0
			this.vx *= 0.3
			this.vz *= 0.3
		}
		if (spec.air) {
			if (this.t > 0.13 && this.home2) {
				this.home2 = false
				this.vx *= 0.2
				this.vz *= 0.2
				this.vy = Number.min(this.vy, 1.6)
			}
			this.vy = Number.max(this.vy, -3)
		} else if (!Option.contains(this.k, 'rise')) {
			const drag = this.t < spec.on[0] ? 0 : 14
			this.vx = damp(this.vx, 0, drag, dt)
			this.vz = damp(this.vz, 0, drag, dt)
		}
		if (this.t >= spec.end) this.go('free')
	}

	private missRope(stick: number, want: number) {
		const aim = stick > 0.3 ? want : Option.getOrElse(this.eye, () => this.yaw)
		this.yaw = aim
		this.rope = Option.some({
			boss: false,
			miss: true,
			stub: Option.none(),
			x: this.x + fx(aim) * 8,
			y: 2.6,
			z: this.z + fz(aim) * 8
		})
		this.go('rope')
		this.sim.say('dry', {who: this})
	}

	private throwRope(stick: number, want: number) {
		if (this.ropeWait > 0) {
			if (this.ground) this.missRope(stick, want)
			return
		}
		if (stick > 0.3 && this.pull(want)) return
		const aimYaw = this.ropeAimYaw(stick, want)
		Option.match(this.pickRopeTarget(aimYaw, stick), {
			onNone: () => {
				this.missRope(stick, want)
			},
			onSome: target => {
				this.rope = Option.some(target)
				this.ropeWait = this.w.pull ? 0.45 : 0.9
				this.go('rope')
				this.yaw = Math.atan2(target.x - this.x, target.z - this.z)
				if (target.boss) this.sim.boss.hooked(this)
				this.sim.emitRope(this)
			}
		})
	}

	private ropeAimYaw(stick: number, want: number) {
		if (stick > 0.3) return want
		return Option.match(this.tgt, {
			onNone: () => Option.getOrElse(this.eye, () => this.yaw),
			onSome: target => Math.atan2(target.x - this.x, target.z - this.z)
		})
	}

	private pickRopeTarget(aimYaw: number, stick: number) {
		const ledge = this.findLedgeRope(aimYaw, stick)
		const withStub = this.findStubRope(aimYaw, stick, ledge)
		return this.findBossRope(aimYaw, withStub).target
	}

	private findLedgeRope(aimYaw: number, stick: number) {
		const steps = Array.range(3, 33)
		for (const i of steps) {
			const x = this.x + fx(aimYaw) * i * 0.5
			const z = this.z + fz(aimYaw) * i * 0.5
			if (Math.abs(x) > HALF || Math.abs(z) > HALF) break
			const height = this.sim.groundAt(x, z)
			if (height - this.y > 1.6) {
				return {
					cost: Option.isSome(this.tgt) && stick <= 0.3 ? 30 : 1.2 + i * 0.05,
					target: Option.some<RopeTarget>({
						boss: false,
						miss: false,
						stub: Option.none(),
						x: x + fx(aimYaw) * 0.6,
						y: height + 0.1,
						z: z + fz(aimYaw) * 0.6
					})
				}
			}
		}
		return {cost: 1e9, target: Option.none<RopeTarget>()}
	}

	private findStubRope(
		aimYaw: number,
		stick: number,
		initial: {readonly cost: number; readonly target: Option.Option<RopeTarget>}
	) {
		return Array.reduce(this.sim.stubs, initial, (acc, s) => {
			if (s.tall < 2) return acc
			const d = hyp2(s.x - this.x, s.z - this.z)
			const a = Math.abs(wrap(Math.atan2(s.x - this.x, s.z - this.z) - aimYaw))
			if (!Number.between(d, {maximum: 17, minimum: 1.6}) || a > 0.5) return acc
			const cost = a * 9 + d * 0.15 + (Option.isSome(this.tgt) && stick <= 0.3 ? 20 : 0)
			if (cost >= acc.cost) return acc
			return {
				cost,
				target: Option.some<RopeTarget>({boss: false, miss: false, stub: Option.some(s), x: s.x, y: s.h + 0.1, z: s.z})
			}
		})
	}

	private findBossRope(aimYaw: number, initial: {readonly cost: number; readonly target: Option.Option<RopeTarget>}) {
		if (!this.sim.boss.alive) return initial
		const d = hyp2(this.sim.boss.x - this.x, this.sim.boss.z - this.z)
		const a = Math.abs(wrap(Math.atan2(this.sim.boss.x - this.x, this.sim.boss.z - this.z) - aimYaw))
		if (d >= 18 || (a >= 0.8 && d >= 4 && this.chain.n === 0)) return initial
		const cost = a * 9 + d * 0.1 - 2
		if (cost >= initial.cost) return initial
		return {
			cost,
			target: Option.some<RopeTarget>({
				boss: true,
				miss: false,
				stub: Option.none(),
				x: this.sim.boss.x,
				y: 2.6,
				z: this.sim.boss.z
			})
		}
	}

	// The rope round a friend: up they go, towards him.
	pull(want: number, options: {readonly target?: Fighter} = {}) {
		return pipe(
			options.target,
			Option.fromNullishOr,
			Option.orElse(() => this.findPullTarget(want)),
			Option.exists(friend => this.launchPulledFriend(friend))
		)
	}

	private findPullTarget(want: number) {
		const bossAngle = Math.abs(wrap(Math.atan2(this.sim.boss.x - this.x, this.sim.boss.z - this.z) - want))
		return Array.reduce(this.sim.people, {angle: 0.35, target: Option.none<Fighter>()}, (acc, p) => {
			if (p === this || p.s === 'down') return acc
			const d = hyp2(p.x - this.x, p.z - this.z)
			const a = Math.abs(wrap(Math.atan2(p.x - this.x, p.z - this.z) - want))
			const limit = this.thumb ? acc.angle + 0.2 : acc.angle
			if (d < 14 && a < limit && bossAngle > a) return {angle: a, target: Option.some(p)}
			return acc
		}).target
	}

	private launchPulledFriend(friend: Fighter) {
		if (friend.s !== 'free' && friend.s !== 'brace' && friend.s !== 'move' && friend.s !== 'rope') return false
		this.ropeWait = this.w.pull ? 0.7 : 1.4
		this.rope = Option.some({
			boss: false,
			miss: true,
			stub: Option.none(),
			who: friend,
			x: friend.x,
			y: friend.y + 1.2,
			z: friend.z
		})
		this.yaw = Math.atan2(friend.x - this.x, friend.z - this.z)
		this.go('rope')
		const dx = this.sim.boss.x - friend.x
		const dz = this.sim.boss.z - friend.z
		const dist = nonZero(hyp2(dx, dz))
		const speed = clamp(Number.decrement(dist), 0, 6)
		friend.launchPulled(this, (dx / dist) * speed, this.w.pull ? 10.5 : 9, (dz / dist) * speed)
		this.sim.emitPull(this, friend)
		return true
	}

	private ropeStep(dt: number) {
		Option.match(this.rope, {
			onNone: () => {
				this.go('free')
			},
			onSome: r => {
				this.stepRopeTarget(dt, r)
			}
		})
	}

	private stepRopeTarget(dt: number, r: RopeTarget) {
		if (r.miss) {
			this.vx *= 0.97
			this.vz *= 0.97
			if (this.t > 0.2) {
				this.rope = Option.none()
				this.go('free')
			}
			return
		}
		const targetPos: Vec3 = r.boss ? this.sim.boss.bones.hc : [r.x, r.y, r.z]
		if (r.boss) {
			this.rope = Option.some({...r, x: targetPos[0], y: targetPos[1], z: targetPos[2]})
		}
		if (this.t < 0.07) {
			this.vx *= 0.9
			this.vz *= 0.9
			return
		}
		const dx = targetPos[0] - this.x
		const dz = targetPos[2] - this.z
		const dy = targetPos[1] + (r.boss ? 0.5 : 0.8) - this.y
		const horiz = hyp2(dx, dz)
		const stop = r.boss ? 1.2 : 0.3
		const dist = nonZero(hyp2(Number.max(0, horiz - stop), dy))
		const speed = Number.min(26, 8 + (this.t - 0.07) * 130)
		const scale = Number.max(0, horiz - stop) / nonZero(horiz)
		if (dist < speed * dt + 0.35 || this.t > 1) {
			this.go('free')
			this.rope = Option.none()
			this.vy = r.boss ? 4.6 : 3
			this.vx *= 0.08
			this.vz *= 0.08
			return
		}
		this.vx = ((dx * scale) / dist) * speed
		this.vz = ((dz * scale) / dist) * speed
		this.vy = (dy / dist) * speed
	}

	// A friend's edge: a quarter of a piece, and out of the way with you. In the air you keep your chain.
	nudge(p: Fighter, a: number, at: Vec3, k: number) {
		this.bump = 0.6
		this.vx = fx(a) * 6.5 * k
		this.vz = fz(a) * 6.5 * k
		if (this.ground) {
			this.vy = 1.6
			this.go('hurt')
			this.t = 0.3
		}
		this.bruise += 0.25
		this.sim.say('nudge', {v: {at, by: p}, who: this})
		if (this.bruise > 0.99) {
			this.bruise = 0
			this.pieces = Number.decrement(this.pieces)
			if (this.pieces <= 0) {
				this.pieces = 0
				this.falls = Number.increment(this.falls)
				this.go('down')
				this.raise = 0
				this.inChain = false
			}
		}
		this.sim.emitHurt(this, at, {down: this.s === 'down', from: p, k, nudge: true})
	}

	hit(from: {readonly x: number; readonly z: number}, k: number, at: Vec3) {
		const a = Math.atan2(this.x - from.x, this.z - from.z)
		const mineUp: boolean = this.inChain
		this.inChain = false
		if (mineUp && this.chain.n > 0 && !this.sim.up()) {
			this.sim.say('lost', {v: this.chain.n, who: this})
			this.sim.chain = makeChain()
		}
		this.slip = false
		this.rope = Option.none()
		this.vx = fx(a) * 9 * k
		this.vz = fz(a) * 9 * k
		this.vy = 4.5
		this.yaw = a + Math.PI
		this.buf = Option.none()
		this.inv = 1.1
		this.sim.stats.hurt[this.id] = Number.increment(this.sim.stats.hurt[this.id] ?? 0)
		this.pieces = Number.decrement(this.pieces)
		if (this.pieces <= 0) {
			this.pieces = 0
			this.bruise = 0
			this.falls = Number.increment(this.falls)
			this.go('down')
			this.raise = 0
			this.sim.emitHurt(this, at, {down: true, from, k, nudge: false})
		} else {
			this.go('hurt')
			this.sim.emitHurt(this, at, {down: false, from, k, nudge: false})
		}
	}
}

export class Shade extends Fighter {
	override readonly foe: boolean = true
	readonly spec: EnemySpec
	backWait = 6
	hurtT = 0
	prey: Option.Option<Fighter> = Option.none()
	waitTime = 0
	wind = 0

	constructor(sim: Sim, id: number, spec: EnemySpec = SHADE) {
		super(sim, id, id % 2 === 1 ? 9 : -9, -9 + (id - 8) * 3)
		this.spec = spec
		this.go('down')
		this.backWait = 6 + (id - 8) * 3
	}

	override start() {
		super.start()
		this.weapon = 'blade'
		this.long = Predicate.isUndefined(this.spec) ? 1.1 : this.spec.long
		this.wind = 0
		this.pieces = Predicate.isUndefined(this.spec) ? 3 : this.spec.pieces
		this.s = 'down'
		this.t = 0
		this.backWait = 6 + (this.id - 8) * 3
		this.rest = 1
		this.hurtT = 0
		this.waitTime = 0
		this.prey = Option.none()
	}

	override get safe() {
		return !this.foe
	}

	override link() {
		return !this.foe
	}

	override feet(y0: number) {
		if (!this.foe) super.feet(y0)
	}

	override landed(v: number) {
		if (!this.foe) super.landed(v)
	}

	override hit(from: {readonly x: number; readonly z: number}, k: number, at: Vec3) {
		if (!this.foe) super.hit(from, k, at)
	}

	applyFoeMark(mark: FoeSyncMark) {
		if (mark.s === 'down' && this.s !== 'down') this.sim.say('gone', {v: {at: [this.x, this.y, this.z]}, who: this})
		if (mark.wind > 0 && this.wind <= 0) this.sim.say('raise', {who: this})
		const comes = mark.s !== 'down' && this.s === 'down'
		this.x = mark.x
		this.y = mark.y
		this.z = mark.z
		this.vx = mark.vx
		this.vy = mark.vy
		this.vz = mark.vz
		this.yaw = mark.yaw
		this.s = mark.s
		this.t = mark.t
		this.pieces = mark.pieces
		this.wind = mark.wind
		this.backWait = mark.backWait
		if (comes) this.sim.say('comes', {who: this})
		posePerson(this, this.sim.boss, 0, this.sim.time)
	}

	get lit() {
		return this.s === 'move' && this.wind < 0.42 && this.t < 0.24
	}

	live(dt: number) {
		if (this.sim.boss.s === 'wait' || !this.sim.boss.alive) {
			if (!this.sim.boss.alive && this.s !== 'down') {
				this.s = 'down'
				this.t = 0
				this.sim.say('gone', {who: this})
			}
			this.t += dt
			return
		}
		if (this.s === 'down' && !this.respawnShade(dt)) return
		this.waitTime -= dt
		const best = this.pickPrey()
		this.prey = best
		this.tgt = best
		const control = this.chaseOrWind(best)
		this.stepWindup(dt, best)
		this.step(dt, {...IDLE_INPUT, mx: control.mx, mz: control.mz, press: control.press}, {first: true})
	}

	private respawnShade(dt: number) {
		this.t += dt
		this.backWait -= dt
		if (this.backWait >= 0 || this.sim.boss.s === 'turn') return false
		const alive = Array.filter(this.sim.people, p => p.s !== 'down')
		const pick = alive[Math.floor(this.sim.R() * alive.length)]
		if (Predicate.isUndefined(pick)) return false
		const a = Math.atan2(pick.x - this.sim.boss.x, pick.z - this.sim.boss.z) + (this.sim.R() < 0.5 ? -1.4 : 1.4)
		this.x = clamp(pick.x + fx(a) * 5, Number.increment(-HALF), Number.decrement(HALF))
		this.z = clamp(pick.z + fz(a) * 5, Number.increment(-HALF), Number.decrement(HALF))
		this.y = this.sim.groundAt(this.x, this.z)
		this.vx = 0
		this.vy = 0
		this.vz = 0
		this.pieces = this.spec.pieces
		this.wind = 0
		this.go('rise')
		this.waitTime = 0.8
		this.sim.say('comes', {who: this})
		return true
	}

	private pickPrey() {
		return Array.reduce(this.sim.people, {best: Option.none<Fighter>(), dist: 1e9}, (acc, p) => {
			if (p.s === 'down') return acc
			const d =
				hyp2(p.x - this.x, p.z - this.z) +
				(Option.contains(this.sim.boss.tgt, p) ? 4 : 0) +
				(Array.some(this.sim.foes, f => f !== this && Option.contains(f.prey, p)) ? 5 : 0)
			return d < acc.dist ? {best: Option.some(p), dist: d} : acc
		}).best
	}

	private chaseOrWind(best: Option.Option<Fighter>) {
		if (this.s !== 'free') return {mx: 0, mz: 0, press: Array.empty<ActionKind>()}
		return Option.match(best, {
			onNone: () => ({mx: 0, mz: 0, press: Array.empty<ActionKind>()}),
			onSome: target => {
				const d = hyp2(target.x - this.x, target.z - this.z)
				const a = Math.atan2(target.x - this.x, target.z - this.z)
				if (d > 1.9) {
					const k = d > 6 ? 0.8 : 0.55
					const jumpPress: readonly ActionKind[] =
						this.sim.time - this.wallT < 0.05 && this.ground ? ['jump'] : Array.empty<ActionKind>()
					return {mx: fx(a) * k, mz: fz(a) * k, press: jumpPress}
				}
				if (
					this.waitTime < 0 &&
					Array.countBy(this.sim.foes, f => f.wind > 0) < Math.ceil(this.sim.people.length / 4) &&
					Math.abs(target.y - this.y) < 1.5
				) {
					this.startShadeWind(a)
				}
				return {mx: 0, mz: 0, press: Array.empty<ActionKind>()}
			}
		})
	}

	private startShadeWind(aimYaw: number) {
		this.yaw = aimYaw
		this.k = Option.some('l3')
		this.m = Option.some(MOVES.l3)
		this.n = Number.increment(this.n)
		this.done = false
		this.last = Option.none()
		this.goal = Option.none()
		this.wind = this.spec.wind
		this.go('move')
		this.vx = 0
		this.vz = 0
		this.sim.say('raise', {who: this})
	}

	private stepWindup(dt: number, best: Option.Option<Fighter>) {
		if (this.s !== 'move' || this.wind <= 0) return
		this.wind -= dt
		this.t = 0.05 - dt
		if (this.wind > 0.2) {
			Option.map(best, target => {
				this.yaw += wrap(Math.atan2(target.x - this.x, target.z - this.z) - this.yaw) * (1 - Math.exp(-5 * dt))
			})
		}
		if (this.wind <= 0) {
			this.vx = fx(this.yaw) * 7
			this.vz = fz(this.yaw) * 7
			this.waitTime = 2.6 + this.sim.R() * 1.5
			this.sim.say('swing', {v: 'l3', who: this})
		}
	}

	cuts(a: BladeEdge, now: BladeEdge) {
		const mark = `f${this.n}${this.id}`
		for (const p of this.sim.people) {
			if (p.s !== 'down' && p.s !== 'rise' && p.cutBy !== mark && this.checkCutPerson(p, mark, a, now)) return
		}
	}

	private checkCutPerson(p: Fighter, mark: string, a: BladeEdge, now: BladeEdge) {
		const body = capsule(p)
		const hit = cut(a, now, [{a: body.a, b: body.b, part: 'x', r: body.r}], Option.none(), -0.05)[0]
		if (Predicate.isUndefined(hit)) return false
		p.setCutBy(mark)
		if (p.safe || p.inv > 0) {
			this.sim.emitClean(p, {over: false})
			return false
		}
		if (p.s === 'brace' || (p.s === 'move' && p.t < parryLimit(p) && isCalm(p))) {
			this.done = true
			this.sim.emitClang(this, hit.at, [0, 1, 0], 'door')
			this.pieces = 1
			this.struck(p, hit.at)
			return true
		}
		p.hit(this, 0.6, hit.at)
		return false
	}

	override struck(p: Fighter, at: Vec3) {
		this.wind = 0
		const a = Math.atan2(this.x - p.x, this.z - p.z)
		this.vx = fx(a) * 7
		this.vz = fz(a) * 7
		this.vy = 2.5
		this.waitTime = 0.9
		this.pieces = Number.decrement(this.pieces)
		if (this.pieces <= 0) {
			this.go('down')
			this.backWait = this.spec.respawn + this.sim.R() * 5
			this.sim.say('gone', {v: {at}, who: this})
		} else {
			this.go('hurt')
			this.t = 0.1
		}
	}
}

export class Doorman implements PosedBoss {
	readonly R: number
	readonly sim: Sim
	readonly spec: BossSpec
	anger = 0
	b: Option.Option<BlowSpec> = Option.none()
	back = 0.6
	bag: readonly number[] = []
	base = 0
	blowId = 0
	bones: BossBones
	bumped = false
	dmg = 0
	done = MutableHashSet.empty<number>()
	face = 1
	fall = 0
	first: Option.Option<Fighter> = Option.none()
	fl = 0
	flPart = 'body'
	flinch = 0
	goal = 7
	guard = 0
	how = ''
	i = 0
	idle = 0.5
	k: Option.Option<BlowKind> = Option.none()
	kx = 0
	kz = 0
	landed = false
	last = -1
	last2: Option.Option<Fighter> = Option.none()
	lastT: Option.Option<Fighter> = Option.none()
	leaf = 0
	leap: Option.Option<{
		readonly X: number
		readonly Z: number
		readonly x: number
		readonly y: number
		readonly z: number
	}> = Option.none()
	left = 0
	mix = 1
	next = 0
	noted = false
	open = 0
	openT = 0
	over: Option.Option<Fighter> = Option.none()
	pose: Option.Option<BossPose> = Option.none()
	poseKey = ''
	prev: Option.Option<BossPose> = Option.none()
	s: BossState = 'wait'
	said = false
	sinceHit = 9
	sinceKnee = 0
	slow = 0
	spare = 1.2
	string: readonly BlowKind[] = []
	sx = 0
	sz = 0
	t = 0
	tgt: Option.Option<Fighter> = Option.none()
	through: Option.Option<Fighter> = Option.none()
	touched = false
	trick: Option.Option<BossTrick> = Option.none()
	ts = 1
	under = false
	vx = 0
	vy = 0
	vz = 0
	walk = 0
	was: BossBones
	x = 0
	y = 0
	yaw = 0
	z = -8

	constructor(sim: Sim, spec: BossSpec = DOORMAN) {
		this.sim = sim
		this.spec = spec
		this.R = spec.radius
		poseBoss(this, 0, 0)
		this.bones = bonesBoss(this)
		this.was = this.bones
		this.start()
	}

	private get isClient() {
		return this.sim.authority === 'client'
	}

	start() {
		this.guard = 0
		this.left = 0
		this.spare = 1.2
		this.sinceKnee = 0
		this.sinceHit = 9
		this.anger = 0
		this.next = 0
		this.first = Option.none()
		this.last2 = Option.none()
		this.x = 0
		this.z = Option.isSome(this.sim.o.only) || this.sim.o.drill ? 1 : -8
		this.y = 0
		this.vy = 0
		this.base = 0
		this.fall = 0
		this.yaw = 0
		this.dmg = 0
		this.face = 1
		this.s = 'wait'
		this.t = 0
		this.ts = 1
		this.slow = 0
		this.open = 0
		this.openT = 0
		this.how = ''
		this.back = 0.6
		this.string = []
		this.i = 0
		this.last = -1
		this.tgt = Option.none()
		this.lastT = Option.none()
		this.k = Option.none()
		this.b = Option.none()
		this.done = MutableHashSet.empty<number>()
		this.vx = 0
		this.vz = 0
		this.kx = 0
		this.kz = 0
		this.walk = 0
		this.idle = 0.5
		this.flinch = 0
		this.fl = 0
		this.flPart = 'body'
		this.bumped = false
		this.pose = Option.none()
		this.poseKey = ''
		this.prev = Option.none()
		this.leaf = 0
		this.bag = []
		this.trick = Option.none()
		this.leap = Option.none()
		this.blowId = 0
		poseBoss(this, 0, 0)
		this.bones = bonesBoss(this)
		this.was = this.bones
	}

	applySyncMark(mark: BossSyncMark, late: number, options: {readonly soft?: boolean} = {}) {
		const stateChanged = this.s !== mark.s || this.blowId !== mark.blowId || this.face !== mark.face
		const lead = clamp(late, 0, 0.25)
		const targetX = mark.x + mark.vx * lead
		const targetZ = mark.z + mark.vz * lead
		const dist = hyp2(targetX - this.x, targetZ - this.z)
		if (options.soft !== true || stateChanged || dist > 3) {
			this.x = targetX
			this.y = mark.y
			this.z = targetZ
			this.base = mark.base
			this.yaw = mark.yaw
		} else {
			this.x = damp(this.x, targetX, 18, 0.05)
			this.y = damp(this.y, mark.y, 18, 0.05)
			this.z = damp(this.z, targetZ, 18, 0.05)
			this.base = damp(this.base, mark.base, 18, 0.05)
			this.yaw = wrap(this.yaw + wrap(mark.yaw - this.yaw) * 0.5)
		}
		if (this.blowId !== mark.blowId) this.resetBlowFlags()
		// A step between two messages would leave a gap in his swing.
		const time = mark.t + lead
		this.assignSyncFields(mark, lead, stateChanged || Math.abs(time - this.t) > 0.06 ? time : this.t)
	}

	private resetBlowFlags() {
		this.done = MutableHashSet.empty<number>()
		this.said = false
		this.landed = false
		this.touched = false
		this.over = Option.none()
		this.through = Option.none()
		this.leap = Option.none()
	}

	private assignSyncFields(mark: BossSyncMark, lead: number, time: number) {
		this.blowId = mark.blowId
		this.vx = mark.vx
		this.vy = mark.vy
		this.vz = mark.vz
		this.dmg = mark.dmg
		this.face = mark.face
		this.s = mark.s
		this.t = time
		this.k = mark.k
		this.b = Option.map(mark.k, k => ({...this.spec.blows[k], dur: mark.blowDur, tell: mark.blowTell}))
		this.i = mark.i
		this.how = mark.how
		this.open = Number.max(0, mark.open - lead)
		this.openT = mark.openT + lead
		this.kx = mark.kx
		this.kz = mark.kz
		this.guard = mark.guard
		this.spare = mark.spare
		this.anger = mark.anger
		this.left = mark.left
		this.flinch = Number.max(this.flinch, mark.flinch)
		this.fl = mark.fl
		this.flPart = mark.flPart
		this.trick = Option.map(mark.trickKind, kind => ({kind, side: mark.trickSide}))
		this.tgt = Option.flatMapNullishOr(mark.tgt, place => this.sim.people[place])
		this.sim.lesson = mark.lesson
		poseBoss(this, 0, this.sim.time)
		this.bones = bonesBoss(this)
		this.was = this.bones
	}

	counterClang(by: Fighter) {
		if (this.s !== 'idle' || this.t <= 0.1) return
		this.tgt = Option.some(by)
		this.string = [this.face === 2 ? 'crush' : 'shove']
		this.i = 0
		this.begin({quick: true})
	}

	// Somebody left the fight.
	forget(people: readonly Fighter[]) {
		this.tgt = Option.filter(this.tgt, p => Array.contains(people, p))
		this.lastT = Option.filter(this.lastT, p => Array.contains(people, p))
		this.last2 = Option.filter(this.last2, p => Array.contains(people, p))
		this.first = Option.filter(this.first, p => Array.contains(people, p))
	}

	recordHitFrom(by: Fighter) {
		this.last2 = Option.some(by)
	}

	consumeReelHit() {
		if (this.s === 'reel') this.left = Number.decrement(this.left)
	}

	markBlowDone(id: number) {
		MutableHashSet.add(this.done, id)
	}

	markTouched() {
		this.touched = true
	}

	setOver(p: Fighter) {
		this.over = Option.some(p)
	}

	setThrough(p: Fighter) {
		this.through = Option.some(p)
	}

	get alive() {
		return this.s !== 'dead'
	}

	get hp() {
		return 1 - this.dmg / this.spec.full
	}

	get lit() {
		return this.s === 'blow' && Option.exists(this.b, b => this.t < b.tell + b.dur && b.tell - this.t < LIT) ? 1 : 0
	}

	go(state: BossState) {
		this.s = state
		this.t = 0
	}

	// What the door does not cover is open, always.
	soft(part: string) {
		return part !== 'door' && this.s !== 'turn' && this.s !== 'wait'
	}

	ramp(x: number, z: number) {
		if (this.s !== 'reel' || this.how !== 'ramp' || this.y > 0.05 || this.t < 0.1) return Option.none()
		const k = nonZero(this.bones.door.A[0] ** 2 + this.bones.door.A[2] ** 2)
		const s =
			((x - this.bones.door.c[0]) * this.bones.door.A[0] + (z - this.bones.door.c[2]) * this.bones.door.A[2]) / k
		const w = (x - this.bones.door.c[0]) * this.bones.door.W[0] + (z - this.bones.door.c[2]) * this.bones.door.W[2]
		if (Math.abs(s) > HL + 0.1 || Math.abs(w) > HW + 0.2) return Option.none()
		const y = this.bones.door.c[1] + s * this.bones.door.A[1] + HT
		return Option.some({at: [x, y, z] satisfies Vec3, s, y})
	}

	pick() {
		const alive = Array.filter(this.sim.people, p => p.s !== 'down')
		if (!Array.isArrayNonEmpty(alive)) return Option.none<Fighter>()
		if (this.sim.lesson < 3) {
			const friend = Array.findFirst(alive, p => p !== this.sim.me)
			if (Option.isSome(friend)) return friend
		}
		if (this.sim.quiet > 0.7 && this.sim.me.s !== 'down' && !this.sim.o.equal) return Option.some(this.sim.me)
		const weights = Array.map(alive, p => this.targetWeight(p))
		const threshold = this.sim.R() * Number.sumAll(weights)
		const picked = pipe(
			alive,
			Array.zip(weights),
			Array.reduce({chosen: Option.none<Fighter>(), rem: threshold}, (acc, pair) => {
				if (Option.isSome(acc.chosen)) return acc
				const rem = acc.rem - pair[1]
				return rem <= 0 ? {chosen: Option.some(pair[0]), rem} : {chosen: acc.chosen, rem}
			})
		).chosen
		return Option.orElse(picked, () => Option.some(alive[0]))
	}

	private targetWeight(p: Fighter) {
		if (this.sim.o.equal) {
			return (Option.contains(this.lastT, p) ? 0.3 : 1) * Number.increment(p.idle ** 2 * 0.15)
		}
		const friendBase =
			Math.abs(this.sim.groundAt(p.x, p.z) - this.base) > 1.2 || hyp2(p.x - this.x, p.z - this.z) > 8 ? 0.02 : 0.7
		const base = p === this.sim.me ? this.sim.o.love : friendBase
		const focusMult = p === this.sim.me ? 9 : 0.01
		return (
			base *
			(this.sim.people.length > 1 &&
			((Option.isSome(this.lastT) && !Option.contains(this.lastT, this.sim.me)) ||
				this.s === 'turn' ||
				hyp2(this.sim.me.x - this.x, this.sim.me.z - this.z) > 6.5)
				? focusMult
				: 1)
		)
	}

	choose() {
		const initial = this.one()
		if (this.sim.crowd < 1 || this.sim.lesson < 3 || Option.isSome(this.sim.o.only)) return initial
		const near = Array.countBy(this.sim.people, p => p.s !== 'down' && hyp2(p.x - this.x, p.z - this.z) < 6)
		const wide: readonly BlowKind[] = this.face === 2 ? ['arm', 'drop', 'slide'] : ['sweep', 'drop', 'slide']
		const rest: readonly BlowKind[] =
			this.face === 2 ? ['jab', 'crush', 'arm', 'hook'] : ['slam', 'shove', 'sweep', 'late']
		const leadChance = (0.25 + 0.1 * this.sim.crowd) * (this.face === 2 ? 0.6 : 1)
		const seeded: readonly BlowKind[] =
			near > 1 && this.sim.R() < leadChance
				? [wide[Math.floor(this.sim.R() * 3)] ?? 'slide', ...Array.drop(initial, 1)]
				: initial
		return this.extendString(seeded, near, wide, rest)
	}

	private extendString(
		initial: readonly BlowKind[],
		near: number,
		wide: readonly BlowKind[],
		rest: readonly BlowKind[]
	) {
		const result = MutableRef.make(initial)
		while (MutableRef.get(result).length < 2 + this.sim.crowd * 0.5 && this.sim.R() < 0.35 + this.sim.crowd * 0.1) {
			const next: BlowKind =
				near > 1 && this.sim.R() < 0.5
					? (wide[Math.floor(this.sim.R() * 3)] ?? 'slide')
					: (rest[Math.floor(this.sim.R() * 4)] ?? 'slam')
			MutableRef.set(result, [...MutableRef.get(result), next])
		}
		return MutableRef.get(result)
	}

	private one() {
		if (Option.isSome(this.sim.o.only)) {
			return Option.match(this.sim.o.only, {
				onNone: () => Array.of<BlowKind>('slam'),
				onSome: k => Array.of<BlowKind>(k)
			})
		}
		if (this.sim.lesson < 3 && this.sim.people.length > 1) {
			return Array.of<BlowKind>((['slam', 'sweep', 'shove'] as const)[this.sim.lesson] ?? 'slam')
		}
		const target = Option.getOrElse(this.tgt, () => this.sim.me)
		const d = hyp2(target.x - this.x, target.z - this.z)
		if (Math.abs(this.sim.groundAt(target.x, target.z) - this.base) > 1.2) return Array.of<BlowKind>('drop')
		if (d > 8.5) return Array.of<BlowKind>('slide')
		const list = this.face === 2 ? this.spec.two : this.spec.one
		const picked = this.drawFromBag(list, d)
		return this.simplifyForFriend(target, picked)
	}

	private drawFromBag(list: readonly (readonly BlowKind[])[], d: number) {
		if (Array.isReadonlyArrayEmpty(this.bag)) {
			this.bag = pipe(
				list,
				Array.map((_item, idx) => idx),
				Array.sort(() => (this.sim.R() < 0.5 ? -1 : 1))
			)
		}
		const lastIdx = Option.getOrElse(Array.last(this.bag), Function.constant(0))
		this.bag = Array.dropRight(this.bag, 1)
		if (list[lastIdx]?.[0] === 'slide' && d < 3.5 && Array.isReadonlyArrayNonEmpty(this.bag)) {
			const nextIdx = Option.getOrElse(Array.last(this.bag), Function.constant(0))
			this.bag = [lastIdx, ...Array.dropRight(this.bag, 1)]
			return list[nextIdx] ?? Array.of<BlowKind>('slam')
		}
		return list[lastIdx] ?? Array.of<BlowKind>('slam')
	}

	private simplifyForFriend(target: Fighter, picked: readonly BlowKind[]) {
		if (target === this.sim.me || this.sim.weight >= 2) return picked
		const first = picked[0] ?? 'slam'
		if (first !== 'late' && first !== 'hook' && first !== 'jab' && first !== 'slide' && first !== 'drop') {
			return Array.of<BlowKind>(first)
		}
		return Array.of<BlowKind>(this.face === 2 ? 'crush' : 'slam')
	}

	note(target: Option.Option<Fighter>) {
		if (this.noted) return
		Option.map(target, p => {
			const habits = this.sim.habits[p.id]
			if (Predicate.isUndefined(habits)) return
			this.noted = true
			Option.map(p.act, act => {
				if (act.t < this.sim.time - this.t) return
				const label = this.classifyHabitAction(act.a, act.y)
				const key = blowKin(Option.getOrElse(this.k, Function.constant('slam' as const)))
				const entry = habits[key]
				if (Predicate.isUndefined(entry)) {
					habits[key] = {a: label, n: 1}
				} else if (entry.a === label) {
					entry.n = Number.increment(entry.n)
				} else {
					entry.a = label
					entry.n = 1
				}
			})
		})
	}

	private classifyHabitAction(a: ActionKind, y: number) {
		if (a === 'light') return 'parry'
		if (a !== 'dodge') return a
		const r = fx(y) * rx(this.yaw) + fz(y) * rz(this.yaw)
		const f = fx(y) * fx(this.yaw) + fz(y) * fz(this.yaw)
		if (Math.abs(r) > Math.abs(f) * 0.6) return r > 0 ? 'right' : 'left'
		return f > 0 ? 'back' : 'through'
	}

	begin(options: {readonly quick?: boolean} = {}) {
		this.noted = false
		this.lastT = this.tgt
		Option.map(this.tgt, target => {
			target.resetIdle()
		})
		const k = this.string[this.i] ?? 'slam'
		this.k = Option.some(k)
		this.b = Option.some(this.resolveBlowSpec(k, options))
		this.done = MutableHashSet.empty<number>()
		this.leap = Option.none()
		this.blowId = Number.increment(this.blowId)
		this.go('blow')
		this.said = false
		this.landed = false
		this.over = Option.none()
		this.through = Option.none()
		this.touched = false
		this.sim.stats.blows = Number.increment(this.sim.stats.blows)
		this.sim.emitBossEvent('tell', k, Option.none())
	}

	private resolveBlowSpec(k: BlowKind, options: {readonly quick?: boolean}) {
		const quick = options.quick === true
		const base = this.spec.blows[k]
		const chainedTell = this.i > 0 ? Number.max(0.74, base.tell * 0.86) : base.tell
		const initialTell = quick ? base.tell * 0.92 : chainedTell
		const angryTell = this.anger > 0 ? Number.max(0.72, initialTell * (1 - 0.03 * this.anger)) : initialTell
		this.trick = !quick && this.i === 0 ? Option.flatMap(this.tgt, target => trickForHabit(k, target)) : Option.none()
		if (this.sim.lesson < 3 && !quick) {
			this.trick = Option.none()
			this.sim.tries = Number.increment(this.sim.tries)
			if (this.sim.tries > 5) this.sim.lesson = 3
			return {...base, tell: 1.75}
		}
		return Option.match(this.trick, {
			onNone: () => ({...base, tell: angryTell}),
			onSome: q => {
				this.sim.say('learned', {v: q, who: this})
				const nonLateTell = q.kind === 'quick' ? 1 : angryTell + 0.12
				return {...base, tell: q.kind === 'late' ? angryTell + 0.5 : nonLateTell}
			}
		})
	}

	private turn(to: number, rate: number, dt: number) {
		this.yaw = wrap(this.yaw + clamp(wrap(to - this.yaw), -rate * dt, rate * dt))
	}

	// His guard: parries, big and air cuts wear it down; left alone it comes back. More of you must do more.
	wear(k: number, at: Vec3) {
		this.sinceHit = 0
		const prevGuard: number = this.guard
		this.guard = Number.min(1, this.guard + k / (0.8 + 0.2 * this.sim.weight) / (1 + 0.12 * this.anger))
		if (Math.floor(this.guard * 4) > Math.floor(prevGuard * 4)) {
			this.sim.say('bent', {v: {at, k: this.guard}, who: this})
		}
	}

	get due() {
		return this.guard >= 1 && this.sinceKnee > APART && this.spare > 1.2
	}

	// Something of his went wrong. Only for a moment, and only as often as SHARE lets him: else it just costs him guard.
	opened(how: HelpKind, options: {readonly by?: Fighter} = {}) {
		const spec = HELP[how]
		if (this.sim.lesson < 3) this.sim.lesson = Number.increment(this.sim.lesson)
		if (this.s === 'blow') this.note(this.tgt)
		const fooled = Option.isSome(this.trick) && this.s === 'blow' && how !== 'crash'
		this.trick = Option.none()
		const byOpt = Option.fromNullishOr(options.by)
		const who = Option.orElse(byOpt, () => this.tgt)
		if (fooled) this.handleFooled(who, byOpt)
		const clearTime = Option.match(who, {onNone: Function.constant(9), onSome: Struct.get('clear')})
		const wearScale =
			(how === 'parry' ? GUARD.parry : GUARD.own) *
			(fooled ? 1.6 : 1) *
			(how === 'crash' || clearTime > 0.35 ? 1 : 0.25)
		this.wear(wearScale, partAt(this.bones, 'body'))
		this.string = []
		if (this.due) {
			this.breakGuard(options)
			return
		}
		const reserve = this.guard > 0.55 && this.sinceKnee > APART - 3 ? 1.2 : 0
		if (how !== 'parry' && this.spare < spec.t + reserve) {
			this.flinch = 1
			this.shut('bent', 0.3)
			return
		}
		this.helpless(how, options)
	}

	private handleFooled(who: Option.Option<Fighter>, by: Option.Option<Fighter>) {
		this.sim.chain.hold = this.sim.time + 1.2
		Option.map(who, fighter => {
			fighter.link('read', partAt(this.bones, 'head'))
		})
		this.sim.say('fooled', {v: Option.getOrUndefined(by), who: this})
	}

	helpless(how: HelpKind, options: {readonly by?: Fighter} = {}) {
		const spec = HELP[how]
		this.open = spec.t
		this.left = spec.hits
		this.openT = 0
		this.how = how
		this.go('reel')
		this.vx = 0
		this.vz = 0
		this.leap = Option.none()
		this.sim.stats.opens = Number.increment(this.sim.stats.opens)
		this.sim.emitBossEvent('open', how, Option.fromNullishOr(options.by), {by: options.by, how})
	}

	breakGuard(options: {readonly by?: Fighter} = {}) {
		this.guard = 0
		this.sinceKnee = 0
		this.string = []
		this.helpless('knee', options)
		this.sim.emitBossEvent('broken', '', Option.fromNullishOr(options.by), options.by)
	}

	// The one hit: everybody's chain goes in with it, friends may join while it lasts.
	finish(p: Fighter, at: Vec3) {
		this.helpless('fin', {by: p})
		this.react('body', [fx(p.yaw), 0, fz(p.yaw)], 1.2)
		this.take(FINISH * p.aimed * Number.min(1.3, p.force), p, {whole: true})
		this.sim.emitBossFinish(p, at)
		if (this.sim.chain.n > 0) {
			this.sim.cash(p)
		} else {
			p.enterCashGround(0.7)
		}
	}

	// And up: everybody back, and angrier.
	up(options: {readonly shove?: boolean} = {}) {
		const shove = options.shove === true
		this.anger = Number.min(4, this.anger + (shove ? 1 : 0))
		this.shut('up', 0.12)
		this.next = 0.05
		if (!shove) return
		this.sim.emitBossEvent('rises', '', Option.none())
		for (const p of this.sim.people) this.pushUp(p)
	}

	pushUp(p: Fighter) {
		if (p.s === 'down' || hyp2(p.x - this.x, p.z - this.z) > 5) return
		p.applyBossPush(Math.atan2(p.x - this.x, p.z - this.z), 10, {inv: 0.5, vy: 4})
	}

	pushTurn(p: Fighter) {
		if (p.s === 'down' || hyp2(p.x - this.x, p.z - this.z) >= 7) return
		p.applyBossPush(Math.atan2(p.x - this.x, p.z - this.z), 11, {hurt: true, inv: 0.8, vy: 4})
	}

	shut(how: string, back: number) {
		this.open = 0
		this.how = how
		this.back = back
		this.go('spent')
		this.sim.emitBossEvent('shut', '', Option.none())
	}

	step(dt: number) {
		this.stepTimers(dt)
		const toTarget = Option.match(this.tgt, {
			onNone: () => this.yaw,
			onSome: target => Math.atan2(target.x - this.x, target.z - this.z)
		})
		const dist = Option.match(this.tgt, {
			onNone: Function.constant(0),
			onSome: target => hyp2(target.x - this.x, target.z - this.z)
		})
		this.was = this.bones
		const vel = this.stepState(dt, toTarget, dist)
		if (this.s === 'dead') this.y = Number.max(0, this.y - 6 * dt)
		this.stepPhysics(dt, vel.vx, vel.vz)
		poseBoss(this, dt, this.sim.time)
		this.bones = bonesBoss(this)
		if (this.s === 'blow' && Option.exists(this.b, b => this.t > b.tell - 0.02 && this.t < b.tell + b.dur + 0.02)) {
			this.sim.blow(this)
		}
	}

	private stepTimers(dt: number) {
		this.t += dt
		this.flinch = damp(this.flinch, 0, 7, dt)
		this.sinceKnee += dt
		this.sinceHit += dt
		if (this.s !== 'wait') {
			this.spare = Number.min(3, this.spare + (SHARE - (this.s === 'reel' || this.s === 'stuck' ? 1 : 0)) * dt)
		}
		if (this.sinceHit > 2.5) this.guard = Number.max(0, this.guard - dt / 12)
		if (!this.isClient && this.due && this.s !== 'reel' && this.s !== 'turn' && this.sinceHit < 0.3 && this.alive) {
			Option.match(this.last2, {
				onNone: () => {
					this.breakGuard()
				},
				onSome: by => {
					this.breakGuard({by})
				}
			})
		}
	}

	private stepState(dt: number, toTarget: number, dist: number) {
		if (this.s === 'wait') return this.stepWait()
		if (this.s === 'idle') return this.stepIdle(dt, toTarget, dist)
		if (this.s === 'blow') return this.stepBlow(dt, toTarget, dist)
		if (this.s === 'spent') return this.stepSpent(dt)
		if (this.s === 'reel') return this.stepReel(dt)
		if (this.s === 'turn') return this.stepTurn(dt)
		return {vx: 0, vz: 0}
	}

	private stepWait() {
		if (!this.isClient && Array.some(this.sim.people, p => hyp2(p.x - this.x, p.z - this.z) < 11)) {
			this.tgt = this.sim.o.equal ? this.pick() : Option.some(this.sim.me)
			this.go('idle')
			this.idle = 0.5
			this.sim.say('begin', {who: this})
		}
		return {vx: 0, vz: 0}
	}

	private shouldRepick(target: Option.Option<Fighter>) {
		return Option.match(target, {
			onNone: Function.constTrue,
			onSome: p =>
				p.s === 'down' ||
				(!this.sim.o.equal &&
					this.sim.quiet > 1.1 &&
					p !== this.sim.me &&
					this.sim.me.s !== 'down' &&
					this.sim.lesson > 2)
		})
	}

	private stepIdle(dt: number, toTarget: number, dist: number) {
		if (!this.isClient && this.shouldRepick(this.tgt)) {
			this.tgt = this.pick()
			return {vx: 0, vz: 0}
		}
		return Option.match(this.tgt, {
			onNone: () => ({vx: 0, vz: 0}),
			onSome: target => {
				this.turn(toTarget, 3.2, dt)
				const speed = dist > 3.4 ? 3 : 0
				if (
					!this.isClient &&
					this.t > this.idle &&
					((dist < 5.4 && Math.abs(target.y - this.base) < 1.2) || this.t > this.idle + 0.5)
				) {
					this.string = this.choose()
					this.i = 0
					this.begin()
				}
				return {vx: fx(this.yaw) * speed, vz: fz(this.yaw) * speed}
			}
		})
	}

	private stepBlow(dt: number, toTarget: number, dist: number) {
		return Option.match(this.b, {
			onNone: () => ({vx: 0, vz: 0}),
			onSome: b => {
				const left = b.tell - this.t
				const k = Option.getOrElse(this.k, Function.constant('slam' as const))
				if (left > 0) return this.stepBlowTell(dt, b, k, left, toTarget, dist)
				if (this.t < b.tell + b.dur) return this.stepBlowActive(b, k, dist)
				if (!this.isClient) this.after(this.tgt)
				return {vx: 0, vz: 0}
			}
		})
	}

	private stepBlowTell(dt: number, b: BlowSpec, k: BlowKind, left: number, toTarget: number, dist: number) {
		const bend = Option.match(this.trick, {
			onNone: Function.constant(0),
			onSome: q =>
				q.kind === 'side' && dist < 9 ? -q.side * Math.atan2(1.7, Number.max(2, dist)) * clamp(this.t / 0.4) : 0
		})
		const slowRate = left > 0.18 ? 1.1 : 0
		this.turn(toTarget + bend, left > LIT ? 3.6 : slowRate, dt)
		const stepVel = this.blowTellStepVelocity(b, left, dist)
		const vel = b.ring && left < 0.55 ? this.stepBlowLeap(left, dist) : stepVel
		if (left < LIT && !this.said) this.announceLit(k)
		return vel
	}

	private blowTellStepVelocity(b: BlowSpec, left: number, dist: number) {
		if (Predicate.isUndefined(b.step) || left <= 0.1 || Option.isNone(this.tgt)) return {vx: 0, vz: 0}
		const gap = dist - b.step
		if (gap <= 0.1) return {vx: 0, vz: 0}
		const v = Number.min(6.5, (gap / left) * 1.3)
		return {vx: fx(this.yaw) * v, vz: fz(this.yaw) * v}
	}

	private stepBlowLeap(left: number, dist: number) {
		if (Option.isNone(this.leap)) {
			Option.map(this.tgt, target => {
				const a = Math.atan2(target.x - this.x, target.z - this.z)
				const q = Number.max(0, dist - 2.2)
				this.leap = Option.some({
					X: clamp(this.x + fx(a) * q, -13, 13),
					Z: clamp(this.z + fz(a) * q, -13, 13),
					x: this.x,
					y: this.base,
					z: this.z
				})
				this.sim.say('leap', {who: this})
			})
		}
		Option.map(this.leap, leap => {
			const ratio = clamp(1 - left / 0.55)
			const y1 = this.sim.groundAt(leap.X, leap.Z)
			this.x = lerp(leap.x, leap.X, ratio)
			this.z = lerp(leap.z, leap.Z, ratio)
			this.base = lerp(leap.y, y1, ratio) + Math.sin(ratio * Math.PI) * 3
		})
		return {vx: 0, vz: 0}
	}

	private announceLit(k: BlowKind) {
		this.said = true
		const f0 = fx(this.yaw)
		const f2 = fz(this.yaw)
		const r0 = rx(this.yaw)
		const r2 = rz(this.yaw)
		this.under = Array.some(this.sim.people, p => {
			const dx = p.x - this.x
			const dz = p.z - this.z
			const ahead = dx * f0 + dz * f2
			return p.s !== 'down' && ahead > -0.5 && ahead < 6.5 && Math.abs(dx * r0 + dz * r2) < 1.7
		})
		this.sim.say('lit', {v: k, who: this})
	}

	private stepBlowActive(b: BlowSpec, k: BlowKind, dist: number) {
		if (!this.landed) this.onBlowLanded(b, k, dist)
		if (Predicate.isUndefined(b.speed)) return {vx: 0, vz: 0}
		if (hyp2(this.x - this.sx, this.z - this.sz) > this.goal) this.t = b.tell + b.dur
		if (!this.isClient) this.checkSlideStubCrash()
		return {vx: fx(this.yaw) * b.speed, vz: fz(this.yaw) * b.speed}
	}

	private onBlowLanded(b: BlowSpec, k: BlowKind, dist: number) {
		this.landed = true
		this.sx = this.x
		this.sz = this.z
		this.goal = clamp(dist + 3.2, 7, 21)
		this.sim.say(k === 'slide' ? 'slide' : 'blow', {v: k, who: this})
		if (
			this.isClient ||
			Predicate.isNotUndefined(b.arc) ||
			Predicate.isNotUndefined(b.speed) ||
			k === 'shove' ||
			k === 'jab'
		) {
			return
		}
		const nonHookReach = b.ring ? 1.2 : 4.2
		const reach = k === 'hook' ? 6.8 : nonHookReach
		this.sim.crack(this.x + fx(this.yaw) * reach, this.z + fz(this.yaw) * reach)
	}

	private checkSlideStubCrash() {
		for (const s of this.sim.stubs) {
			if (
				s.tall > 1 &&
				Math.abs(this.x - s.x) < Number.increment(s.w) &&
				Math.abs(this.z - s.z) < Number.increment(s.w)
			) {
				s.tall = 0.32
				this.sim.emitStubBreak(s)
				this.opened('crash')
				return
			}
		}
	}

	private stepSpent(dt: number) {
		const vx: number = this.kx
		const vz: number = this.kz
		this.kx = damp(this.kx, 0, 6, dt)
		this.kz = damp(this.kz, 0, 6, dt)
		if (!this.isClient && this.t > this.back) this.rest()
		return {vx, vz}
	}

	private stepReel(dt: number) {
		this.openT += dt
		this.open -= dt
		if (!this.isClient && (this.open <= 0 || (this.left <= 0 && this.openT > 0.25))) {
			this.up({shove: this.how === 'fin'})
		}
		return {vx: 0, vz: 0}
	}

	private stepTurn(dt: number) {
		this.y = Number.max(0, this.y - 6 * dt)
		if (this.t > 0.8 && !this.bumped) {
			this.bumped = true
			this.face = 2
			this.bag = []
			if (!this.isClient) {
				this.sim.emitBossEvent('second', '', Option.none())
				for (const p of this.sim.people) this.pushTurn(p)
			}
		}
		if (!this.isClient && this.t > 1.4) this.rest()
		return {vx: 0, vz: 0}
	}

	private stepPhysics(dt: number, vx: number, vz: number) {
		this.vx = vx
		this.vz = vz
		this.walk += hyp2(vx, vz) * dt
		const x0: number = this.x
		const z0: number = this.z
		this.x += vx * dt
		this.z += vz * dt
		this.stepLedgeCrash(x0, z0, vx, vz)
		this.stepFloorFollow(dt)
		this.pushBossFromStubs()
		this.x = clamp(this.x, -HALF + 1.2, HALF - 1.2)
		this.z = clamp(this.z, -HALF + 1.2, HALF - 1.2)
	}

	private stepLedgeCrash(x0: number, z0: number, vx: number, vz: number) {
		const moveSign = Math.sign(vx * fx(this.yaw) + vz * fz(this.yaw))
		const aheadX = this.x + fx(this.yaw) * 0.5 * moveSign
		const aheadZ = this.z + fz(this.yaw) * 0.5 * moveSign
		if (this.sim.groundAt(aheadX, aheadZ) - this.base <= 0.9 || Option.isSome(this.leap)) return
		const hx = this.x + fx(this.yaw)
		const hz = this.z + fz(this.yaw)
		if (
			!this.isClient &&
			this.s === 'blow' &&
			Option.exists(this.b, b => Predicate.isNotUndefined(b.speed) && this.t > b.tell)
		) {
			this.sim.crack(hx, hz)
			this.sim.crack(hx, hz)
			this.sim.say('break', {who: {x: hx, y: this.base, z: hz}})
			this.opened('crash')
		}
		this.x = x0
		this.z = z0
	}

	private stepFloorFollow(dt: number) {
		if (Option.isSome(this.leap) && Option.exists(this.b, b => this.t < b.tell)) return
		const groundY = this.sim.groundAt(this.x, this.z)
		if (groundY > this.base - 0.02) {
			if (this.fall > 5) this.sim.say('thud', {who: this})
			this.base = damp(this.base, groundY, 25, dt)
			this.fall = 0
		} else {
			this.fall += 22 * dt
			this.base = Number.max(groundY, this.base - this.fall * dt)
			if (this.base - groundY < 0.12) {
				this.base = groundY
				this.fall = 0
			}
		}
	}

	private pushBossFromStubs() {
		if (this.s === 'blow' && Option.exists(this.b, b => Predicate.isNotUndefined(b.speed))) return
		for (const s of this.sim.stubs) {
			const dx = this.x - s.x
			const dz = this.z - s.z
			const radius = s.w + 0.75
			if (s.tall > 1 && Math.abs(dx) < radius && Math.abs(dz) < radius) {
				if (Math.abs(dx) > Math.abs(dz)) this.x = s.x + Math.sign(dx) * radius
				else this.z = s.z + Math.sign(dz) * radius
			}
		}
	}

	private after(target: Option.Option<Fighter>) {
		const k = Option.getOrElse(this.k, Function.constant('slam' as const))
		this.note(this.tgt)
		if (
			(k === 'slam' || k === 'crush' || k === 'drop') &&
			!this.touched &&
			(k === 'drop' ? Option.isSome(this.over) : this.under)
		) {
			this.opened('ramp')
			return
		}
		if ((k === 'sweep' || k === 'arm') && !this.touched && Option.isSome(this.over)) {
			Option.map(this.over, by => {
				this.opened('spin', {by})
			})
			return
		}
		if (k === 'slide' && !this.touched && Option.isSome(this.through)) {
			Option.map(this.through, by => {
				this.opened('trip', {by})
			})
			return
		}
		if (k === 'jab' && !this.touched) {
			this.opened('hand')
			return
		}
		this.follow(target)
	}

	private follow(target: Option.Option<Fighter>) {
		this.i = Number.increment(this.i)
		if (this.i >= this.string.length || !Array.some(this.sim.people, p => p.s !== 'down')) {
			this.shut('', this.sim.quiet > 0.5 ? 0.35 : 0.55)
			return
		}
		if (this.shouldRepick(target)) {
			this.tgt = this.pick()
		} else if (this.sim.crowd > 0 && this.sim.lesson > 2 && this.sim.R() < 0.3 + this.sim.crowd * 0.12) {
			Option.map(target, current => {
				const others = Array.filter(
					this.sim.people,
					p => p !== current && p.s !== 'down' && hyp2(p.x - this.x, p.z - this.z) < 9
				)
				const chosen = others[Math.floor(this.sim.R() * others.length)]
				if (Predicate.isNotUndefined(chosen)) this.tgt = Option.some(chosen)
			})
		}
		this.begin()
	}

	private rest() {
		this.tgt = Option.orElse(this.pick(), () => this.tgt)
		this.go('idle')
		this.idle = this.next > 0 || this.sim.quiet > 0.7 ? 0.08 : lerp(0.2, 0.5, this.sim.R()) * (1 - 0.12 * this.anger)
		this.next = 0
		this.kx = 0
		this.kz = 0
	}

	hooked(p: Fighter) {
		const k = Option.getOrElse(this.k, Function.constant('slam' as const))
		if (this.s === 'blow' && (k === 'late' || k === 'hook') && Option.exists(this.b, b => this.t < b.tell - 0.08)) {
			this.opened('yank', {by: p})
			this.first = Option.some(p)
		} else if (
			this.s === 'reel' &&
			this.how === 'yank' &&
			Option.isSome(this.first) &&
			!Option.contains(this.first, p)
		) {
			this.first = Option.none()
			this.wear(GUARD.back, partAt(this.bones, 'head'))
			this.sim.emitBossEvent('flat', '', Option.some(p), p)
			p.link('rope', partAt(this.bones, 'head'), {two: true})
		}
	}

	react(part: string, d: Vec3, k: number) {
		this.flPart = part
		this.fl = Math.atan2(d[0], d[2])
		this.flinch = Number.min(1.3, this.flinch + k)
	}

	take(amount: number, p: Fighter, options: {readonly whole?: boolean} = {}) {
		const scaled = options.whole === true ? amount : amount / this.sim.tough
		const half = this.spec.full / 2
		const prevDmg: number = this.dmg
		this.dmg = this.face === 2 ? Number.min(this.spec.full, prevDmg + scaled) : Number.min(half, prevDmg + scaled)
		this.sim.stats.dealt[p.id] = (this.sim.stats.dealt[p.id] ?? 0) + (this.dmg - prevDmg)
		if (
			Math.floor((this.dmg / this.spec.full) * this.spec.slabs) >
			Math.floor((prevDmg / this.spec.full) * this.spec.slabs)
		) {
			this.sim.say('slab', {v: Math.floor((this.dmg / this.spec.full) * this.spec.slabs), who: this})
		}
		if (this.dmg >= this.spec.full) {
			this.go('dead')
			this.open = 0
			this.sim.won = true
			this.sim.emitBossEvent('dead', '', Option.some(p), p)
		} else if (this.face === 1 && this.dmg >= half) {
			this.bumped = false
			this.open = 0
			this.guard = 0
			this.go('turn')
			this.sim.emitBossEvent('turning', '', Option.none())
		}
	}
}

export class Sim {
	readonly o: {
		readonly boss: BossSpec
		readonly drill: boolean
		readonly enemy: EnemySpec
		equal: boolean
		readonly friends: number
		readonly learn: boolean
		readonly longest: Option.Option<number>
		readonly love: number
		readonly more: number
		readonly only: Option.Option<BlowKind>
		readonly place: PlaceSpec
		readonly seed: number
		readonly tough: Option.Option<number>
		readonly wary: number
	}
	readonly boss: Doorman
	authority: NetAuthority = 'local'
	ball: Option.Option<Ball> = Option.none()
	chain: Chain = makeChain()
	endT = 0
	ev: SimEvent[] = []
	notices: SimNotice[] = []
	foes: readonly Shade[] = []
	ground: Ground
	habits: readonly Record<string, HabitEntry>[] = []
	items: readonly GroundItem[] = []
	lesson: number
	lost = false
	me: Fighter
	nextId = 9
	people: readonly Fighter[] = []
	quiet = 0
	R: () => number
	stats: SimStats
	stubs: readonly Stub[] = []
	swaps: readonly WeaponSwap[] = []
	time = 0
	tries = 0
	watch: Option.Option<WatchCut> = Option.none()
	watchBlow: Option.Option<WatchBlow> = Option.none()
	won = false
	onBlowCheck: Option.Option<BlowCheckFn> = Option.none()

	// His body in this step, for everybody who may bump into it.
	private himself: readonly Capsule[] = []

	constructor(options: SimOptions = {}) {
		this.o = buildSimConfig(options)
		const count = clamp(Number.increment(this.o.friends), 1, MAX_PLAYERS)
		this.lesson = this.o.learn ? 0 : 3
		this.R = rng(this.o.seed)
		this.ground = new Ground(this.o.place.map)
		this.stats = createStats()
		this.boss = new Doorman(this, this.o.boss)
		this.people = Array.makeBy(count, i => {
			const home = this.o.place.homes[i] ?? [0, 7]
			return new Fighter(this, i, home[0], home[1])
		})
		this.me = this.people[0] ?? new Fighter(this, 0, 0, 7)
		if (!this.o.equal) {
			for (const p of this.people) {
				if (p !== this.me) p.setPower(0.2)
			}
		}
		this.foes = count >= 4 ? Array.makeBy(Math.floor(count / 2), i => new Shade(this, 8 + i, this.o.enemy)) : []
		this.start()
	}

	groundAt(x: number, z: number) {
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at samples arena floor elevation
		return this.ground.at(x, z)
	}

	setEqual(options: {readonly equal: boolean}) {
		this.o.equal = options.equal
	}

	applyStubs(stubs: readonly {readonly i: number; readonly tall: number}[]) {
		for (const s of stubs) {
			const target = this.stubs[s.i]
			if (Predicate.isNotUndefined(target)) {
				target.tall = s.tall
				target.h = target.y + target.tall
			}
		}
	}

	applyItems(
		items: readonly {
			readonly id: number
			readonly k: Option.Option<WeaponId>
			readonly skill: Option.Option<string>
			readonly x: number
			readonly z: number
		}[]
	) {
		this.items = Array.map(items, item => ({
			id: item.id,
			k: item.k,
			skill: item.skill,
			x: item.x,
			y: this.groundAt(item.x, item.z),
			z: item.z
		}))
	}

	applyChain(mark: {
		readonly cuts: number
		readonly has: readonly string[]
		readonly hold: number
		readonly n: number
		readonly t: number
		readonly who: Option.Option<number>
	}) {
		if (mark.n === 0 && this.chain.n === 0) return
		const next = makeChain()
		next.n = mark.n
		next.cuts = mark.cuts
		next.hold = mark.hold
		next.t = mark.t
		next.who = Option.flatMapNullishOr(mark.who, place => this.people[place])
		for (const k of mark.has) MutableHashSet.add(next.has, k)
		next.marks = this.chain.marks
		this.chain = next
	}

	applyBall(
		mark: Option.Option<{
			readonly a: Vec3
			readonly at: Vec3
			readonly dur: number
			readonly from: number
			readonly n: number
			readonly t: number
			readonly to: Option.Option<number>
		}>
	) {
		this.ball = Option.map(mark, b => ({
			a: b.a,
			at: b.at,
			back: false,
			dur: b.dur,
			from: this.people[b.from] ?? this.me,
			met: false,
			n: b.n,
			ok: false,
			seen: -1,
			t: b.t,
			to: Option.flatMapNullishOr(b.to, place => this.people[place])
		}))
	}

	recordBallDecision(decision: {readonly back: boolean; readonly ok: boolean; readonly seen: number}) {
		this.ball = Option.map(this.ball, b => ({...b, back: decision.back, ok: decision.ok, seen: decision.seen}))
		return decision
	}

	applyFoes(marks: readonly FoeSyncMark[]) {
		for (const pair of Array.zip(marks, this.foes)) {
			pair[1].applyFoeMark(pair[0])
		}
	}

	applyFightState(fight: {
		readonly lost: boolean
		readonly seconds: number
		readonly tiles: Parameters<Ground['apply']>[0]
		readonly won: boolean
	}) {
		this.time = fight.seconds
		this.won = fight.won
		this.lost = fight.lost
		this.ground = new Ground(this.o.place.map)
		this.ground.apply(fight.tiles)
	}

	recordChainCut(p: Fighter, dir: Vec3, part: string) {
		this.chain.cuts = Number.increment(this.chain.cuts)
		this.chain.fast = Number.max(this.chain.fast, p.force)
		this.chain.marks = [...this.chain.marks, {dir, f: 0.5, i: 0, off: [0, 0, 0], part, yaw: this.boss.yaw}]
	}

	advanceBallPass(by: Fighter, at: Vec3) {
		return Option.match(this.ball, {
			onNone: () => Option.none<{readonly n: number; readonly to: Option.Option<Fighter>}>(),
			onSome: b => {
				if (!Option.contains(b.to, by)) return Option.none()
				by.link(`pass${b.n}`, at, {two: true})
				const nextN = Number.increment(b.n)
				this.ball = Option.some({...b, n: nextN})
				this.sendBall(by)
				return Option.some({n: nextN, to: Option.flatMap(this.ball, Struct.get('to'))})
			}
		})
	}

	// Adjusts active fighters (1 to 8) dynamically as players join or leave a room.
	ensureCount(count: number) {
		const target = clamp(count, 1, MAX_PLAYERS)
		if (target === this.people.length) return
		if (target > this.people.length) {
			const extra = Array.makeBy(target - this.people.length, offset => {
				const id = this.people.length + offset
				const home = this.o.place.homes[id] ?? [0, 7]
				const fighter = new Fighter(this, id, home[0], home[1])
				fighter.resetAt(fighter.x, this.groundAt(fighter.x, fighter.z), fighter.z)
				posePerson(fighter, this.boss, 0, this.time)
				return fighter
			})
			this.people = [...this.people, ...extra]
		} else {
			const people = Array.take(this.people, target)
			this.people = people
			this.boss.forget(people)
			this.chain.who = Option.filter(this.chain.who, p => Array.contains(people, p))
			// What flew to or from them lands nowhere.
			this.ball = Option.filter(this.ball, b => b.from.id < target && !Option.exists(b.to, p => p.id >= target))
			this.swaps = Array.filter(this.swaps, s => s.to.id < target)
		}
		const wantFoes = target >= 4 ? Math.floor(target / 2) : 0
		if (wantFoes > this.foes.length) {
			const extra = Array.makeBy(wantFoes - this.foes.length, offset => {
				const shade = new Shade(this, 8 + this.foes.length + offset, this.o.enemy)
				posePerson(shade, this.boss, 0, this.time)
				return shade
			})
			this.foes = [...this.foes, ...extra]
		} else if (wantFoes < this.foes.length) {
			this.foes = Array.take(this.foes, wantFoes)
		}
	}

	// How many of you count: a computer friend counts a fifth. What he can bear and how often he opens follows it.
	get weight() {
		return Number.sumAll(Array.map(this.people, Struct.get('power')))
	}

	get crowd() {
		return clamp(this.weight - 1.5, 0, 3.5)
	}

	get tough() {
		return Option.getOrElse(this.o.tough, () =>
			Array.every(this.people, p => p.power === 1) ? (TOUGH[Number.decrement(this.people.length)] ?? 4.2) : HELPED
		)
	}

	get longest() {
		return Option.getOrElse(this.o.longest, () => (this.weight < 3 ? 4 : 3.4))
	}

	get colour() {
		return this.boss.dmg / this.boss.spec.full
	}

	drop(p: Fighter) {
		Option.map(p.dropLastItem(), dropped => {
			const at = {id: this.nextId, x: p.x, y: this.groundAt(p.x, p.z), z: p.z}
			this.nextId = Number.increment(this.nextId)
			this.items = [...this.items, {...at, k: dropped.k, skill: dropped.skill}]
			this.say('dropped', {v: at, who: p})
		})
	}

	start() {
		this.ball = Option.none()
		this.quiet = 0
		this.chain = makeChain()
		this.time = 0
		this.won = false
		this.lost = false
		this.endT = 0
		this.ground = new Ground(this.o.place.map)
		this.stubs = Array.map(this.o.place.stubs, (pos, i) => ({
			h: 3.1,
			i,
			keep: 0,
			low: 1,
			show: 1,
			tall: 3.1,
			w: 0.95,
			x: pos[0],
			y: 0,
			z: pos[1]
		}))
		this.habits = Array.makeBy(MAX_PLAYERS, () => ({}))
		this.nextId = 9
		this.items = Array.map(this.o.place.items, (entry, id) => ({
			id,
			k: Option.some(entry[0]),
			skill: Option.none(),
			x: entry[1],
			y: 0,
			z: entry[2]
		}))
		this.swaps = []
		this.stats = createStats()
		this.boss.start()
		for (const p of [...this.people, ...this.foes]) {
			p.start()
			posePerson(p, this.boss, 0, 0)
		}
		this.say('again')
		this.addNotice(SimNotice.cases.Again.make({}))
	}

	// Once more, on a clock that everybody shares.
	restart() {
		const now: number = this.time
		this.start()
		this.time = now
	}

	crack(x: number, z: number) {
		if (this.authority === 'client') return
		if (Math.abs(x) > HALF || Math.abs(z) > HALF) return
		Option.map(this.ground.strike(x, z), (t: Tile) => {
			this.say('ground', {v: t.state, who: t})
			this.addNotice(SimNotice.cases.Ground.make({id: t.id, state: t.state}))
		})
	}

	up() {
		return this.chain.hold > this.time || Array.some(this.people, p => p.inChain && p.s !== 'down')
	}

	private addNotice(notice: SimNotice) {
		this.notices = [...this.notices, notice]
	}

	say(t: string, options: {readonly v?: unknown; readonly who?: unknown} = {}) {
		this.ev = [...this.ev, {t, v: options.v, who: options.who}]
	}

	emitBossEvent(event: string, how: string, by: Option.Option<Fighter>, value: unknown = how) {
		this.say(event, {v: value, who: this.boss})
		this.addNotice(SimNotice.cases.BossEvent.make({by: Option.map(by, Struct.get('id')), event, how}))
	}

	emitBossFinish(p: Fighter, at: Vec3) {
		this.say('finish', {v: {at}, who: p})
		this.addNotice(SimNotice.cases.BossEvent.make({by: Option.none(), event: 'finish', how: ''}))
	}

	emitStubBreak(s: Stub) {
		this.say('break', {who: s})
		this.addNotice(SimNotice.cases.StubBroke.make({i: s.i}))
	}

	emitHit(
		p: Fighter,
		hit: {
			readonly air: boolean
			readonly at: Vec3
			readonly dir: Vec3
			readonly foe: boolean
			readonly mark?: CutMark
			readonly n?: number
			readonly part: string
			readonly targetId?: number
			readonly w: number
		}
	) {
		this.say('hit', {
			v: {
				air: hit.air,
				at: hit.at,
				dir: hit.dir,
				direction: hit.dir,
				...(hit.foe ? {foe: true} : {}),
				...(Predicate.isUndefined(hit.mark) ? {} : {mark: hit.mark}),
				...(Predicate.isUndefined(hit.n) ? {} : {n: hit.n}),
				part: hit.part,
				place: hit.at,
				w: hit.w,
				weight: hit.w
			},
			who: p
		})
		this.addNotice(
			SimNotice.cases.Hit.make({
				air: hit.air,
				at: hit.at,
				dir: hit.dir,
				fighterId: p.id,
				foe: hit.foe,
				part: hit.part,
				targetId: hit.targetId ?? 0,
				w: hit.w
			})
		)
	}

	emitClang(p: Fighter, at: Vec3, dir: Vec3, part: string) {
		this.say('clang', {v: {at, dir, part}, who: p})
		this.addNotice(SimNotice.cases.Clang.make({at, dir, fighterId: p.id, part}))
	}

	emitClean(p: Fighter, options: {readonly over: boolean}) {
		this.say('clean', {v: options.over ? 'over' : undefined, who: p})
		this.addNotice(SimNotice.cases.Clean.make({fighterId: p.id, over: options.over}))
	}

	emitHop(p: Fighter, at: Vec3, k: string, options: {readonly again: boolean}) {
		this.say('hop', {v: {again: options.again, at, k}, who: p})
		this.addNotice(SimNotice.cases.Hop.make({at, fighterId: p.id, k}))
	}

	emitRope(p: Fighter) {
		this.say('rope', {who: p})
		this.addNotice(SimNotice.cases.Rope.make({fighterId: p.id}))
	}

	emitPull(p: Fighter, target: Fighter) {
		this.say('pull', {v: {who: target}, who: p})
		this.addNotice(SimNotice.cases.Pull.make({fighterId: p.id, targetId: target.id}))
	}

	emitHurt(
		p: Fighter,
		at: Vec3,
		how: {
			readonly down: boolean
			readonly from: {readonly x: number; readonly z: number}
			readonly k: number
			readonly nudge: boolean
		}
	) {
		if (how.down || !how.nudge) this.say(how.down ? 'down' : 'hurt', {v: {at}, who: p})
		this.addNotice(
			SimNotice.cases.Hurt.make({
				at,
				down: how.down,
				fighterId: p.id,
				fromX: how.from.x,
				fromZ: how.from.z,
				k: how.k,
				nudge: how.nudge
			})
		)
	}

	emitFriend(p: Fighter, target: Fighter, at: Vec3) {
		this.addNotice(SimNotice.cases.Friend.make({at, fighterId: p.id, targetId: target.id}))
	}

	emitRaised(p: Fighter, options: {readonly returned: boolean}) {
		this.say(options.returned ? 'return' : 'raised', {who: p})
		this.addNotice(SimNotice.cases.Raised.make({fighterId: p.id, returned: options.returned}))
	}

	targets(me: Fighter) {
		const boss: readonly {readonly s: string; readonly x: number; readonly y: number; readonly z: number}[] = this.boss
			.alive
			? [this.boss]
			: []
		const downed = Array.filter(this.people, p => p !== me && p.s === 'down')
		const foes = Array.filter(this.foes, f => f.s !== 'down')
		return [...boss, ...downed, ...foes]
	}

	step(dt: number, inputs: readonly FighterInput[]) {
		const steps = Number.max(1, Math.ceil(dt / STEP - 0.01))
		for (const i of Array.range(0, Number.decrement(steps))) {
			this.one(dt / steps, inputs, {first: i === 0})
		}
	}

	one(dt: number, inputs: readonly FighterInput[], options: {readonly first?: boolean} = {}) {
		this.time += dt
		this.quiet = this.isPlayerBusy() ? 0 : this.quiet + dt
		this.ground.step(dt)
		for (const s of this.stubs) {
			s.y = this.groundAt(s.x, s.z)
			s.h = s.y + s.tall
		}
		this.boss.step(dt)
		this.resolveIdleChain()
		for (const pair of Array.zip(
			this.people,
			Array.makeBy(this.people.length, i => inputs[i] ?? IDLE_INPUT)
		)) {
			pair[0].step(dt, pair[1], {first: options.first === true})
		}
		if (this.authority !== 'client') {
			for (const f of this.foes) f.live(dt)
		}
		this.apart()
		this.fly(dt)
		this.thrown(dt)
		this.checkAllDown()
		if (this.won || this.lost) this.endT += dt
	}

	// Everybody out of everything, whatever they are doing. Again if a step up or somebody else's elbow put them back in.
	private apart() {
		const own = Array.filter([...this.people, ...this.foes], p => this.moves(p))
		this.himself = this.boss.s === 'dead' ? [] : shapes(this.boss.bones)
		const rounds = MutableRef.make(0)
		while (MutableRef.get(rounds) < 3 && Array.reduce(own, false, (any, p) => this.free(p) || any)) {
			MutableRef.set(rounds, Number.increment(MutableRef.get(rounds)))
		}
	}

	// A person belongs to the machine they play on, everybody else to the server.
	private moves(p: Fighter) {
		if (p.s === 'down' || p.onRamp) return false
		if (this.authority === 'client') return p === this.me
		return this.authority === 'local' || p.foe || p.power < 1
	}

	// What somebody can bump into, as it stands now: him, his door, the others and their shields.
	private things(me: Fighter) {
		const reach = Option.isSome(this.boss.bones.long) ? 14 : 6
		const isNear = this.boss.s !== 'dead' && hyp2(this.boss.x - me.x, this.boss.z - me.z) < reach
		const others = Array.filter(
			[...this.people, ...this.foes],
			q => q !== me && q.s !== 'down' && Math.abs(q.x - me.x) < 3 && Math.abs(q.z - me.z) < 3
		)
		const shields = pipe(
			others,
			Array.filter(q => q.weapon === 'shield'),
			Array.map(shieldBox)
		)
		return {
			boxes: isNear ? [this.boss.bones.door, ...shields] : shields,
			capsules: [...(isNear ? this.himself : []), ...Array.map(others, q => ({...capsule(q), r: 0.2}))]
		} satisfies Things
	}

	private free(p: Fighter) {
		const things = this.things(p)
		const body: Capsule = {...capsule(p), r: 0.24}
		return Option.match(solid(body, things), {
			onNone: Function.constFalse,
			onSome: way => {
				const up = this.stepUp(p, way[0], way[2])
				const lifted: Vec3 = [way[0], way[1] + up, way[2]]
				const isFree = up < 0.5 && depth({a: add(body.a, lifted), b: add(body.b, lifted), r: body.r}, things) <= 0.03
				p.shove(
					isFree
						? way
						: Option.getOrElse(
								escape(body, things, (x, z) => this.stepUp(p, x, z) < 0.5),
								Function.constant(way)
							)
				)
				return true
			}
		})
	}

	// How far up it is to where somebody is pushed; nobody is pushed over the edge.
	private stepUp(p: Fighter, x: number, z: number) {
		if (Math.abs(p.x + x) > HALF - 0.4 || Math.abs(p.z + z) > HALF - 0.4) return 9
		return Number.max(0, this.groundAt(p.x + x, p.z + z) - p.y)
	}

	private isPlayerBusy() {
		if (this.boss.s === 'wait' || this.me.s === 'down' || this.boss.open > 0 || this.me.chain.n > 0) return true
		return (
			this.boss.s === 'blow' &&
			(Option.contains(this.boss.tgt, this.me) ||
				Option.exists(
					this.boss.b,
					b => hyp2(this.boss.x - this.me.x, this.boss.z - this.me.z) < Number.increment(b.len)
				))
		)
	}

	private resolveIdleChain() {
		if (this.authority === 'client' || this.chain.n === 0 || this.up() || this.time - this.chain.t <= 0.1) return
		if (this.chain.cuts > 0) {
			Option.match(this.chain.who, {
				onNone: () => {
					this.say('fizz')
					this.chain = makeChain()
				},
				onSome: who => {
					this.cash(who)
				}
			})
		} else {
			this.say('fizz', {who: Option.getOrUndefined(this.chain.who)})
			this.chain = makeChain()
		}
	}

	private checkAllDown() {
		if (this.authority === 'client' || this.won || this.lost) return
		if (!Array.every(this.people, p => p.s === 'down')) return
		if (this.people.length < 3 && Array.some(this.people, p => p.weapon !== 'bare')) return
		this.lost = true
		this.say('lose')
	}

	// What throws you up when your feet meet it.
	springs(p: Fighter) {
		const bossSprings = this.bossSprings()
		const friendSprings = Array.flatMap(this.people, q => {
			if (q === p || q.s === 'down' || !q.ground) return []
			const isBracing = q.s === 'brace'
			return [
				{
					at: [q.x, q.y + (isBracing ? 1.75 : 1.4), q.z],
					box: Option.none(),
					k: `friend${q.id}`,
					r: isBracing ? 0.5 : 0.28,
					who: Option.some(q)
				} satisfies Spring
			]
		})
		const foeSprings = Array.flatMap(this.foes, f =>
			f !== p && f.s !== 'down'
				? [
						{
							at: [f.x, f.y + 1.4, f.z],
							box: Option.none(),
							k: `foe${f.id}`,
							r: 0.3,
							who: Option.none()
						} satisfies Spring
					]
				: []
		)
		return [...bossSprings, ...friendSprings, ...foeSprings]
	}

	private bossSprings() {
		if (!this.boss.alive || this.boss.s === 'turn') return Array.empty<Spring>()
		const headSpring: Spring = {at: this.boss.bones.hc, box: Option.none(), k: 'head', r: 0.27, who: Option.none()}
		if (
			(this.boss.how === 'ramp' && this.boss.s === 'reel') ||
			(this.boss.s === 'blow' &&
				Option.exists(this.boss.b, b => this.boss.t > b.tell - 0.1 && Predicate.isUndefined(b.speed))) ||
			this.boss.bones.door.c[1] <= 0.8
		) {
			return [headSpring]
		}
		return [
			headSpring,
			{
				at: add(this.boss.bones.door.c, this.boss.bones.door.A, this.boss.bones.door.A[1] > 0 ? HL * 0.9 : -HL * 0.9),
				box: Option.some(this.boss.bones.door),
				k: 'door',
				r: 0,
				who: Option.none()
			}
		]
	}

	// The blade went on: what did it touch?
	cutSwing(p: Fighter) {
		Option.map(p.m, spec => {
			const now = blade(p)
			const prevOpt: Option.Option<BladeEdge> = p.last
			p.setLastBlade(now)
			Option.map(prevOpt, prev => {
				if (!Number.between(p.t, {maximum: spec.on[1], minimum: spec.on[0]}) || p.done || p.isAway) return
				this.resolveSwingCut(p, spec, prev, now)
			})
		})
	}

	private resolveSwingCut(p: Fighter, spec: MoveSpec, prev: BladeEdge, now: BladeEdge) {
		const dir = unit(sub(now.t, prev.t))
		if (p instanceof Shade) {
			p.cuts(prev, now)
			return
		}
		if (this.friends(p, prev, now, dir)) return
		Option.map(this.watch, watch => {
			watch(p, prev, now)
		})
		if (!spec.air && this.tryRaiseDowned(p, prev, now)) return
		this.cutBoss(p, spec, prev, now, dir)
	}

	private tryRaiseDowned(p: Fighter, prev: BladeEdge, now: BladeEdge) {
		const mark = p.n + p.id * 1e6
		for (const o of this.people) {
			if (o !== p && o.s === 'down' && o.t > 0.4 && o.rb !== mark) {
				const c: Vec3 = [o.x, o.y + 0.4, o.z]
				if (Array.isReadonlyArrayNonEmpty(cut(prev, now, [{a: c, b: c, part: 'x', r: 0.55}], Option.none(), HAND))) {
					const shouldStand = o.recordRaiseHit(mark)
					this.say('knock', {v: o.raise, who: o})
					this.addNotice(SimNotice.cases.Knock.make({downedId: o.id, fighterId: p.id}))
					if (shouldStand && this.authority !== 'client') o.stand()
					p.finishSwing()
					return true
				}
			}
		}
		return false
	}

	private cutBoss(p: Fighter, spec: MoveSpec, prev: BladeEdge, now: BladeEdge, dir: Vec3) {
		if (!this.boss.alive || this.boss.s === 'turn' || hyp2(this.boss.x - p.x, this.boss.z - p.z) > 11) return
		const touches = cut(prev, now, shapes(this.boss.bones), Option.some(this.boss.bones.door), HAND)
		if (!Array.isReadonlyArrayNonEmpty(touches)) return
		const soft = Array.filter(touches, c => this.boss.soft(c.part))
		if (!Array.isReadonlyArrayNonEmpty(soft)) {
			this.handleDoorClang(p, touches[0], dir)
			return
		}
		this.applySoftBossCut(p, spec, soft, dir)
	}

	private handleDoorClang(p: Fighter, touchHit: {readonly at: Vec3; readonly part: string}, dir: Vec3) {
		// A parry a little early with a thumb must not bounce off him first.
		if (
			p.thumb &&
			this.boss.s === 'blow' &&
			!Option.contains(this.boss.k, 'slide') &&
			Option.exists(this.boss.b, b => b.tell - this.boss.t < 0.32)
		) {
			return
		}
		if (Option.contains(p.k, 'plunge')) {
			p.finishSwing()
			p.bounce(touchHit.part === 'door' ? 'door' : 'head', 8.6, touchHit.at)
			this.emitClang(p, touchHit.at, dir, touchHit.part)
			return
		}
		if (p === this.me) this.stats.clang = Number.increment(this.stats.clang)
		p.markClang(Math.atan2(p.x - this.boss.x, p.z - this.boss.z))
		this.boss.react('door', mul(dir, 1), 0.12)
		this.emitClang(p, touchHit.at, dir, touchHit.part)
		if (this.authority !== 'client') this.boss.counterClang(p)
	}

	private applySoftBossCut(
		p: Fighter,
		spec: MoveSpec,
		soft: readonly [{readonly at: Vec3; readonly part: string}, ...{readonly at: Vec3; readonly part: string}[]],
		dir: Vec3
	) {
		const uncut = Array.findFirst(soft, c => !p.did(`cut ${c.part}`))
		const hit = spec.air || Option.contains(p.k, 'rise') ? Option.getOrElse(uncut, () => soft[0]) : soft[0]
		const back =
			this.boss.alive && Math.abs(wrap(Math.atan2(p.x - this.boss.x, p.z - this.boss.z) - this.boss.yaw)) > 2.2
		this.boss.recordHitFrom(p)
		const mark = this.findClosestPartMark(hit, dir)
		if (this.boss.s === 'reel' && this.boss.how === 'knee') {
			p.finishSwing()
			this.chain.marks = [...this.chain.marks, mark]
			this.emitHit(p, {air: !p.ground, at: hit.at, dir, foe: false, mark, n: FINISH, part: hit.part, w: spec.w})
			if (this.authority !== 'client') this.boss.finish(p, hit.at)
			return
		}
		this.boss.consumeReelHit()
		if (!spec.air && !Option.contains(p.k, 'rise')) {
			this.applyGroundBossCut(p, spec, hit, dir, {back, mark})
			return
		}
		this.applyAirBossCut(p, spec, hit, dir, {back, isFresh: Option.isSome(uncut), mark})
	}

	private findClosestPartMark(hit: {readonly at: Vec3; readonly part: string}, dir: Vec3) {
		const parts = shapes(this.boss.bones)
		const best = Array.reduce(parts, {dist: 9, f: 0, i: 0}, (acc, shape, i) => {
			if (shape.part !== hit.part) return acc
			const [d, , y] = segSeg(hit.at, hit.at, shape.a, shape.b)
			if (d - shape.r >= acc.dist) return acc
			return {dist: d - shape.r, f: len(sub(y, shape.a)) / nonZero(len(sub(shape.b, shape.a))), i}
		})
		const nearest = parts[best.i] ?? parts[0]
		const base = Predicate.isUndefined(nearest) ? hit.at : add(nearest.a, sub(nearest.b, nearest.a), best.f)
		return {dir, f: best.f, i: best.i, off: sub(hit.at, base), part: hit.part, yaw: this.boss.yaw} satisfies CutMark
	}

	private applyGroundBossCut(
		p: Fighter,
		spec: MoveSpec,
		hit: {readonly at: Vec3; readonly part: string},
		dir: Vec3,
		meta: {readonly back: boolean; readonly mark: CutMark}
	) {
		p.finishSwing()
		this.boss.react(hit.part, dir, 0.35 + spec.w * 0.6)
		const raw = spec.dmg * p.aimed * p.w.dmg * p.force * (this.boss.open > 0 ? 1.5 : 1) * (meta.back ? 1.25 : 1)
		this.emitHit(p, {
			air: !p.ground,
			at: hit.at,
			dir,
			foe: false,
			mark: meta.mark,
			n: Number.round(raw, 0),
			part: hit.part,
			w: spec.w
		})
		if (this.authority !== 'client') {
			this.boss.wear((Option.contains(p.k, 'l3') ? GUARD.big : GUARD.light) * p.aimed * Math.sqrt(p.power), hit.at)
			this.boss.take(raw * p.power, p)
		}
	}

	private applyAirBossCut(
		p: Fighter,
		spec: MoveSpec,
		hit: {readonly at: Vec3; readonly part: string},
		dir: Vec3,
		meta: {readonly back: boolean; readonly isFresh: boolean; readonly mark: CutMark}
	) {
		if (!meta.isFresh) {
			if (!p.graze) {
				p.recordGraze()
				this.say('graze', {v: {at: hit.at, dir, part: hit.part}, who: p})
			}
			return
		}
		p.finishSwing()
		this.chain.cuts = Number.increment(this.chain.cuts)
		this.chain.fast = Number.max(this.chain.fast, p.force)
		this.chain.marks = [...this.chain.marks, meta.mark]
		this.boss.react(hit.part, dir, 0.5 + spec.w * 0.6)
		if (!Option.contains(p.k, 'rise')) p.applyAirCutLift(4.2, {clearAirDodge: true})
		this.emitHit(p, {air: !p.ground, at: hit.at, dir, foe: false, mark: meta.mark, part: hit.part, w: spec.w})
		p.link(`cut ${hit.part}`, hit.at, {two: meta.back})
		if (this.authority !== 'client') {
			this.boss.wear((Option.contains(p.k, 'rise') ? GUARD.big : GUARD.air) * p.aimed * Math.sqrt(p.power), hit.at)
		}
		if (Option.contains(p.k, 'plunge')) p.applyAirCutLift(8.4, {hop: 0.2, toFree: true})
	}

	// The edge knows no friends: a quarter of a piece and a shove. Only a raised shield, or an edge that meets an edge in time, is worth something.
	private friends(p: Fighter, a: BladeEdge, now: BladeEdge, dir: Vec3) {
		return Option.exists(p.m, spec => this.checkFriendHits(p, spec, a, now, dir))
	}

	private checkFriendHits(p: Fighter, spec: MoveSpec, a: BladeEdge, now: BladeEdge, dir: Vec3) {
		const key = p.n + p.id * 1e6
		for (const o of [...this.people, ...this.foes]) {
			if (
				o !== p &&
				o.s !== 'down' &&
				o.s !== 'rise' &&
				o.cutBy !== key &&
				hyp2(o.x - p.x, o.z - p.z) <= 4 &&
				this.checkSingleFriendHit(p, o, spec, key, {a, dir, now})
			) {
				return true
			}
		}
		return false
	}

	private checkSingleFriendHit(
		p: Fighter,
		o: Fighter,
		spec: MoveSpec,
		key: number,
		swing: {readonly a: BladeEdge; readonly dir: Vec3; readonly now: BladeEdge}
	) {
		const body = capsule(o)
		const hit = cut(
			swing.a,
			swing.now,
			[{a: body.a, b: body.b, part: 'x', r: body.r}],
			Option.none(),
			o.foe ? HAND : 0
		)[0]
		if (Predicate.isUndefined(hit)) return false
		o.setCutBy(key)
		if (o instanceof Shade) {
			this.hitShade(p, o, spec, hit.at, swing.dir)
			return false
		}
		return this.hitFriend(p, o, spec, key, hit.at)
	}

	private hitShade(p: Fighter, shade: Shade, spec: MoveSpec, at: Vec3, dir: Vec3) {
		if (this.authority !== 'client') shade.struck(p, at)
		if (spec.air) p.applyAirCutLift(3.6, {clearAirDodge: true})
		if (!p.did(`foe${shade.id}`) && !p.ground) p.link(`foe${shade.id}`, at)
		this.emitHit(p, {
			air: !p.ground,
			at,
			dir,
			foe: true,
			n: Number.round(spec.dmg, 0),
			part: 'foe',
			targetId: shade.id,
			w: spec.w
		})
	}

	private hitFriend(p: Fighter, o: Fighter, spec: MoveSpec, key: number, at: Vec3) {
		if (o.s === 'brace') {
			p.finishSwing()
			p.bounce(`shield${o.id}`, p.did(`shield${o.id}`) ? 6 : 8.8, at)
			p.setMinInv(0.2)
			this.say('shield', {v: {at, by: p}, who: o})
			return true
		}
		if (o.s === 'move' && o.t < 0.16 && !o.done && Math.abs(wrap(Math.atan2(p.x - o.x, p.z - o.z) - o.yaw)) < 1.4) {
			p.finishSwing()
			o.finishSwing()
			o.setCutBy2(key)
			const lo = Number.min(p.id, o.id)
			const hi = Number.max(p.id, o.id)
			p.bounce(`blades${lo}-${hi}${o.id}`, 8.2, at)
			o.bounce(`blades${lo}-${hi}${p.id}`, 8.2, at)
			this.say('blades', {v: {at, by: o}, who: p})
			return true
		}
		if (o.safe || o.inv > 0 || o.bump > 0) return false
		this.stats.friend = Number.increment(this.stats.friend)
		if (this.authority === 'client') {
			this.emitFriend(p, o, at)
		} else {
			o.nudge(p, Math.atan2(o.x - p.x, o.z - p.z), at, clamp(spec.dmg / 40, 0.8, 1.5) * p.force)
		}
		return false
	}

	// Take what lies here, or throw what you hold: the friend catches it and theirs comes back to you.
	take(p: Fighter, stick: number, want: number) {
		const closest = this.findNearestItem(p)
		if (Option.isSome(closest) && p.ground) {
			Option.map(closest, it => {
				this.pickupItem(p, it)
			})
			return
		}
		this.trySwapWeapon(p, stick, want)
	}

	private findNearestItem(p: Fighter) {
		return Array.reduce(this.items, {best: Option.none<GroundItem>(), dist: 1e9}, (acc, item) => {
			const d = hyp2(item.x - p.x, item.z - p.z)
			const slotsFull = Option.isSome(item.skill) && Option.isSome(p.skills[0]) && Option.isSome(p.skills[1])
			if (d < 1.6 && !slotsFull && Math.abs(item.y - p.y) < 1.5 && d < acc.dist) {
				return {best: Option.some(item), dist: d}
			}
			return acc
		}).best
	}

	private pickupItem(p: Fighter, it: GroundItem) {
		const prevWeapon: WeaponId = p.weapon
		if (!p.equipGroundItem(it)) return
		this.items =
			Option.isSome(it.skill) || prevWeapon === 'bare'
				? Array.filter(this.items, i => i !== it)
				: Array.map(this.items, i => (i === it ? {...i, k: Option.some(prevWeapon)} : i))
		this.say('take', {v: Option.getOrElse(it.k, Function.constant('blade' as const)), who: p})
		this.addNotice(SimNotice.cases.Take.make({fighterId: p.id}))
	}

	private trySwapWeapon(p: Fighter, stick: number, want: number) {
		if (Array.isReadonlyArrayNonEmpty(this.swaps) || p.weapon === 'bare') return
		const aimYaw = stick > 0.2 ? want : Option.getOrElse(p.eye, () => p.yaw)
		const best = Array.reduce(this.people, {angle: 1.3, best: Option.none<Fighter>()}, (acc, o) => {
			if (o === p || o.s === 'down' || o.weapon === 'bare' || hyp2(o.x - p.x, o.z - p.z) >= 16) return acc
			const a = Math.abs(wrap(Math.atan2(o.x - p.x, o.z - p.z) - aimYaw))
			return a < acc.angle ? {angle: a, best: Option.some(o)} : acc
		}).best
		Option.map(best, friend => {
			const dur = clamp(hyp2(friend.x - p.x, friend.z - p.z) / 15, 0.35, 0.7)
			this.swaps = [
				...this.swaps,
				{a: [p.x, p.y + 1.3, p.z], at: Option.none(), done: false, dur, k: p.weapon, t: 0, to: friend},
				{
					a: [friend.x, friend.y + 1.3, friend.z],
					at: Option.none(),
					done: false,
					dur,
					k: friend.weapon,
					t: -0.12,
					to: p
				}
			]
			this.say('throw', {v: friend, who: p})
			this.addNotice(SimNotice.cases.Take.make({fighterId: p.id}))
		})
	}

	private thrown(dt: number) {
		for (const s of this.swaps) {
			s.t += dt
			const k = clamp(s.t / s.dur)
			const o = s.to
			const at: Vec3 = [
				lerp(s.a[0], o.x, k),
				lerp(s.a[1], o.y + 1.3, k) + Math.sin(k * Math.PI) * 1.6,
				lerp(s.a[2], o.z, k)
			]
			s.at = Option.some(at)
			if (s.t >= s.dur) {
				o.hold(s.k)
				s.done = true
				if (!o.ground && o.s !== 'down') {
					o.link('catch', at)
					o.applyAirCutLift(4)
				}
				this.say('catch', {v: {at, k: s.k}, who: o})
			}
		}
		if (Array.isReadonlyArrayNonEmpty(this.swaps)) this.swaps = Array.filter(this.swaps, s => !s.done)
		for (const i of this.items) i.y = this.groundAt(i.x, i.z)
	}

	// One holds him from the front, the other cuts his back.
	holding() {
		if (this.boss.s !== 'reel' || this.boss.y >= 0.3) return Option.none<Fighter>()
		return Array.findFirst(
			this.people,
			p =>
				p.s === 'brace' &&
				!p.onRamp &&
				hyp2(p.x - this.boss.x, p.z - this.boss.z) < 2.9 &&
				Math.abs(wrap(Math.atan2(p.x - this.boss.x, p.z - this.boss.z) - this.boss.yaw)) < 1.1
		)
	}

	// Back on the ground: every mark on him opens at once.
	cash(p: Fighter) {
		const chain: Chain = p.chain
		const n: number = chain.n
		const sum = Number.round(p.aimed * worth(n) * Number.increment(Number.decrement(chain.fast) * 0.5), 0)
		const lastMark = chain.marks[Number.decrement(chain.marks.length)]
		const at = Predicate.isUndefined(lastMark)
			? partAt(this.boss.bones, 'body')
			: add(partAt(this.boss.bones, lastMark.part), lastMark.off, 0.5)
		this.chain = makeChain()
		p.enterCashGround(0.5)
		if (!this.boss.alive || this.boss.s === 'turn') return
		const a = Math.atan2(this.boss.x - p.x, this.boss.z - p.z)
		const mended = p.applyCashOut(a, {mended: n >= 5})
		this.stats.cash = [...this.stats.cash, [p.id, n]]
		for (const q of this.people) q.clearChainFlag()
		this.boss.react('body', [fx(a), 0, fz(a)], 0.5 + n * 0.12)
		this.say('cash', {
			v: {at, direction: [fx(a), 0, fz(a)], marks: chain.marks, n, place: at, sum, weight: clamp(n / 7)},
			who: p
		})
		this.addNotice(SimNotice.cases.Cash.make({at, fighterId: p.id, n, sum}))
		if (mended) this.say('mended', {who: p})
		if (this.authority !== 'client') {
			this.boss.wear(GUARD.cash * n, at)
			this.boss.take(sum * (chain.hasFull ? 1 : p.power), p)
		}
	}

	// The last-moment cut: his blow comes loose and flies, at him or to the friend your stick points at.
	parry(p: Fighter, at: Vec3) {
		p.applyParryState()
		this.boss.markBlowDone(p.id)
		if (this.authority !== 'client') this.boss.opened('parry', {by: p})
		if (p === this.me) this.stats.parry = Number.increment(this.stats.parry)
		this.ball = Option.some({
			a: [at[0], at[1], at[2]],
			at: [at[0], at[1], at[2]],
			back: false,
			dur: 0.3,
			from: p,
			met: false,
			n: 1,
			ok: false,
			seen: -1,
			t: 0,
			to: Option.none()
		})
		this.chain.hold = this.time + 3
		p.link('parry', at)
		this.say('parry', {v: {at}, who: p})
		this.addNotice(SimNotice.cases.Parry.make({at, fighterId: p.id}))
		this.sendBall(p)
	}

	sendBall(p: Fighter) {
		this.ball = Option.map(this.ball, b => {
			const y = Math.atan2(p.mx, p.mz)
			const hasStick = hyp2(p.mx, p.mz) > 0.3
			const to = Array.reduce(this.people, {angle: 0.6, target: Option.none<Fighter>()}, (acc, o) => {
				if (o === p || o.s === 'down') return acc
				const a = Math.abs(wrap(Math.atan2(o.x - p.x, o.z - p.z) - y))
				if (hasStick && a < acc.angle && hyp2(o.x - p.x, o.z - p.z) < 13) return {angle: a, target: Option.some(o)}
				return acc
			}).target
			const origin: Vec3 = [b.at[0], b.at[1], b.at[2]]
			const goal: Vec3 = Option.match(to, {
				onNone: () => partAt(this.boss.bones, 'body'),
				onSome: o => [o.x, o.y + 1.1, o.z]
			})
			const dist = hyp2(goal[0] - origin[0], goal[2] - origin[2])
			return {
				...b,
				a: origin,
				dur: Option.isSome(to) ? clamp(dist / 12, 0.45, 0.8) : clamp(dist / 20, 0.14, 0.6),
				from: p,
				met: false,
				t: 0,
				to
			}
		})
	}

	private fly(dt: number) {
		Option.map(this.ball, b => {
			const nextT = b.t + dt
			this.chain.hold = Number.increment(this.time)
			const goal: Vec3 = Option.match(b.to, {
				onNone: () => partAt(this.boss.bones, 'body'),
				onSome: o => [o.x, o.y + 1.1, o.z]
			})
			const k = clamp(nextT / b.dur)
			const nextAt: Vec3 = [
				lerp(b.a[0], goal[0], k),
				lerp(b.a[1], goal[1], k) + Math.sin(k * Math.PI) * (Option.isSome(b.to) ? 1.8 : 0.3),
				lerp(b.a[2], goal[2], k)
			]
			const updated: Ball = {...b, at: nextAt, t: nextT}
			this.ball = Option.some(updated)
			Option.match(updated.to, {
				onNone: () => {
					if (k >= 1) this.finishBallOnBoss(updated)
				},
				onSome: recipient => {
					this.stepBallToFriend(updated, recipient)
				}
			})
		})
	}

	private stepBallToFriend(b: Ball, o: Fighter) {
		const left = b.dur - b.t
		if (!o.isAway && o.s === 'move' && o.t < (o.thumb ? 0.28 : 0.2) && left < (o.thumb ? 0.25 : 0.17)) {
			o.link(`pass${b.n}`, b.at, {two: true})
			const nextN = Number.increment(b.n)
			this.ball = Option.some({...b, n: nextN})
			o.finishSwing()
			this.say('pass', {v: {at: b.at, n: nextN}, who: o})
			this.addNotice(SimNotice.cases.Pass.make({at: b.at, fighterId: o.id}))
			this.sendBall(o)
			return
		}
		// Whoever plays elsewhere may have sent it on already: that takes a moment to arrive.
		if (left < (o.isAway ? -0.4 : -0.12)) {
			this.say('fizz', {who: o})
			this.ball = Option.none()
			this.chain.hold = 0
		}
	}

	private finishBallOnBoss(b: Ball) {
		this.ball = Option.none()
		if (!this.boss.alive || this.boss.s === 'turn') return
		this.chain.cuts = Number.increment(this.chain.cuts)
		this.chain.marks = [
			...this.chain.marks,
			{dir: [0, 1, 0], f: 0.6, i: -1, off: [0, 0, 0], part: 'body', yaw: this.boss.yaw}
		]
		const a = Math.atan2(this.boss.x - b.a[0], this.boss.z - b.a[2])
		this.boss.react('body', [fx(a), 0, fz(a)], 1)
		this.say('back', {v: {at: b.at, n: b.n}, who: this.boss})
		if (this.authority !== 'client') {
			this.boss.wear(GUARD.back + 0.08 * b.n, b.at)
			this.boss.take(20 * b.n * b.from.power, b.from)
		}
		this.chain.hold = this.time + 1.3
	}

	// His blow, this step: the door or the arm as it really went, against each of you.
	blow(b: Doorman) {
		Option.map(Option.all([b.b, b.k]), pair => {
			const spec = pair[0]
			const k = pair[1]
			if (b.t < spec.tell - 0.02) return
			for (const p of this.people) {
				if (
					!MutableHashSet.has(b.done, p.id) &&
					p.s !== 'down' &&
					p.s !== 'rise' &&
					!(this.authority === 'client' && p !== this.me) &&
					this.checkPersonBlow(b, spec, k, p)
				) {
					return
				}
			}
		})
	}

	private checkPersonBlow(b: Doorman, spec: BlowSpec, k: BlowKind, p: Fighter) {
		if (this.tryThumbParry(b, spec, k, p)) return true
		if (spec.ring) {
			this.checkRingBlow(b, spec, p)
			return false
		}
		if (Predicate.isNotUndefined(spec.arc) && p.inChain && !p.ground && p.y - this.groundAt(p.x, p.z) > 0.8) {
			b.markBlowDone(p.id)
			this.emitClean(p, {over: true})
			return false
		}
		const body = capsule(p)
		const tested = testBlowSweep(b, k, body, HAND)
		Option.map(this.watchBlow, watch => {
			watch(p, tested.from, tested.to, body, tested.hit, tested.arm)
		})
		return Option.match(tested.hit, {
			onNone: () => {
				this.checkJumpedOverBlow(b, spec, k, p)
				return false
			},
			onSome: at => this.resolveBlowHit(b, spec, k, p, at)
		})
	}

	private tryThumbParry(b: Doorman, spec: BlowSpec, k: BlowKind, p: Fighter) {
		const parryMove = Option.contains(p.k, 'l1') || (p.thumb && Option.contains(p.k, 'l2'))
		if (
			!p.thumb ||
			!Option.contains(b.tgt, p) ||
			k === 'slide' ||
			p.s !== 'move' ||
			!parryMove ||
			p.t >= parryLimit(p) ||
			!isCalm(p) ||
			b.t < spec.tell + (Predicate.isUndefined(spec.arc) ? 0 : spec.dur * 0.6) ||
			hyp2(b.x - p.x, b.z - p.z) >= Number.increment(spec.len) ||
			Math.abs(this.groundAt(p.x, p.z) - b.base) >= 1.2
		) {
			return false
		}
		this.parry(p, [p.x + fx(p.yaw) * 0.7, p.y + 1.3, p.z + fz(p.yaw) * 0.7])
		return true
	}

	private checkRingBlow(b: Doorman, spec: BlowSpec, p: Fighter) {
		const dist = hyp2(p.x - b.x, p.z - b.z)
		const radius = spec.len * clamp((b.t - spec.tell) / spec.dur + 0.1)
		const groundY = this.groundAt(p.x, p.z)
		if (dist > radius || Math.abs(groundY - b.base) > 1.2) return
		b.markBlowDone(p.id)
		if (p.y - groundY > 0.3) {
			b.setOver(p)
			this.emitClean(p, {over: true})
		} else if (p.safe) {
			this.emitClean(p, {over: false})
		} else if (p.inv <= 0) {
			const at: Vec3 = [p.x, p.y + 0.3, p.z]
			if (Option.exists(this.onBlowCheck, fn => fn(b, p, at, true))) return
			b.markTouched()
			p.hit(b, 1, at)
		}
	}

	private checkJumpedOverBlow(b: Doorman, spec: BlowSpec, k: BlowKind, p: Fighter) {
		if (Predicate.isUndefined(spec.arc) || p.ground) return
		const groundY = this.groundAt(p.x, p.z)
		if (p.y - groundY <= 0.35) return
		if (
			Option.isSome(testBlowSweep(b, k, {a: [p.x, groundY + 0.3, p.z], b: [p.x, groundY + 1.3, p.z], r: 0.3}, 0).hit)
		) {
			b.markBlowDone(p.id)
			b.setOver(p)
			this.emitClean(p, {over: true})
		}
	}

	private resolveBlowHit(b: Doorman, spec: BlowSpec, k: BlowKind, p: Fighter, at: Vec3) {
		if (k === 'shove' && !p.ground && (p.sinceJump < 0.5 || p.inChain)) {
			b.markBlowDone(p.id)
			p.applySpringShove(b.yaw, at)
			if (this.authority !== 'client') b.opened('spring', {by: p})
			return true
		}
		if (canParryBlow(b, k, p)) {
			this.parry(p, at)
			return true
		}
		if (p.safe) {
			b.markBlowDone(p.id)
			this.emitClean(p, {over: false})
			if (k === 'slide') b.setThrough(p)
			return false
		}
		if (p.inv > 0) return false
		b.markBlowDone(p.id)
		if (Option.exists(this.onBlowCheck, fn => fn(b, p, at, false))) return false
		b.markTouched()
		const from = Predicate.isUndefined(spec.arc) ? {x: b.x - fx(b.yaw) * 2, z: b.z - fz(b.yaw) * 2} : {x: b.x, z: b.z}
		p.hit(from, k === 'slide' ? 1.3 : 1, at)
		return false
	}
}

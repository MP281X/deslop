// The hero: one figure for you and every friend. A small skeleton takes a pose, his feet stay where they stand, the cape is laid over what it covers, and arms and blade keep clear of it.
import {Array, Function, Number, Option, Record, Tuple, pipe} from 'effect'

import {Trail} from './brush.ts'
import {Cape, bar} from './cape.ts'
import {clearOf, pushed} from './clear.ts'
import type {Net} from './clear.ts'
import {dressCape, dressLimbs} from './clothes.ts'
import {Cut} from './cut.ts'
import {Feet, stands} from './feet.ts'
import type {Ground, Tread} from './feet.ts'
import {friendOf} from './friends.ts'
import type {Friend} from './friends.ts'
import {STANDING, pose, quickOf, stride, swings} from './moves.ts'
import type {Act, ActName, Gait, Stand} from './moves.ts'
import {BASE} from './score.ts'
import type {Stance} from './score.ts'
import {BONES} from './shell.ts'
import {Side, bootOf, foreOf, legTo, moved, pointing, reach, shinOf, sunk, toward, trunk, wayOf} from './skeleton.ts'
import type {Limb, Sided, Trunk} from './skeleton.ts'

import {Mesh, Pens} from '#looks/model.ts'
import {across, add, clamp, cross, damp, dot, len, mix, mul, smooth, sub, unit, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {HOME, facing, placeBy} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'
import {WEAPON_BY_ID} from '#weapons/list.ts'
import type {WeaponId} from '#weapons/weapon.ts'

const NONE: Vec3 = [0, 0, 0]
const UP: Vec3 = [0, 1, 0]
const PRESSES = [0, 1, 2, 3, 4, 5, 6] as const
const SPRINGS = {drop: [230, 21], kick: [260, 17]} as const
// Up in the air.
const ALOFT: readonly ActName[] = ['air', 'air1', 'air2', 'bounce', 'dive', 'flip', 'kick', 'plunge']
const BRISK: readonly ActName[] = ['dodge', 'dull', 'heave', 'hurt', 'l1', 'l2', 'l3', 'land', 'parry', 'skid']

type Spring = {readonly at: number; readonly v: number}
type Hold = {readonly arms: Sided<Limb>; readonly palm: Vec3; readonly way: Vec3}
type Past = {readonly at: Vec3; readonly hung: Vec3; readonly looks: number; readonly speed: Vec3}

export type Place = {
	readonly at: Vec3
	readonly dt: number
	readonly ground: Ground
	// Near enough that a hand through the cape would be seen.
	readonly isNear: boolean
	readonly time: number
	readonly yaw: number
}

function shorter(v: Vec3, most: number) {
	const l = len(v)
	return l > most ? mul(v, most / l) : v
}

function sprung(s: Spring, tune: readonly [number, number], dt: number) {
	const v = s.v + (-s.at * tune[0] - s.v * tune[1]) * dt
	return {at: s.at + v * dt, v}
}

function spot(frame: Frame, x: number, y: number) {
	return placeBy(frame, [x, y, 0])
}

// An arm that goes back folds that side of the cape in.
function pinned(t: Trunk, arm: Limb, side: Side) {
	return (
		0.72 *
		Array.reduce(
			[
				[arm[1], 0.07],
				[mix(arm[1], arm[2], 0.6), 0.11],
				[arm[2], 0.11]
			] as const,
			0,
			(most: number, point) => {
				const v = sub(point[0], t.chest.at)
				const near = clamp((0.5 + point[1] - dot(v, t.chest.x) * wayOf(side)) / 0.22)
				return Number.max(most, clamp((0.02 - dot(v, t.chest.z)) / 0.14) * near)
			}
		)
	)
}

export class Body {
	readonly bones = new Float32Array(16 * 32)
	readonly mesh: Mesh
	readonly pens: Pens
	readonly trail: Trail
	friend: Friend
	held: WeaponId = 'blade'
	hasFist = false
	head: Vec3 = NONE

	private readonly cut = new Cut(BONES.skin)
	private readonly cape = new Cape()
	private readonly feet = new Feet()
	private act: Act = STANDING
	private now: Stance = BASE
	private off: Stance = BASE
	private gait: Gait
	private springs = {drop: {at: 0, v: 0}, kick: {at: 0, v: 0}} satisfies Record<string, Spring>
	private speed = NONE
	private turn = 0
	private edge = UP
	private swung = NONE
	// What arms and blade give way to keep out of the cape.
	private give: Sided<Vec3> = {L: NONE, R: NONE}
	private bow = NONE
	private last: Option.Option<Past> = Option.none()

	constructor(gl: WebGL2RenderingContext, tone: number) {
		this.friend = friendOf(tone)
		this.gait = {isFlipped: false, own: tone, phase: 0, since: 9, stopped: 9}
		this.mesh = new Mesh(gl, 'moving')
		this.pens = new Pens(gl, 'moving')
		this.trail = new Trail(gl)
	}

	// Which of his feet comes down next, to hear them.
	get foot() {
		return this.act.name === 'run' && this.gait.phase >= 0.5 ? 1 : 0
	}

	// A blow goes through him.
	jolt(power: number) {
		this.springs = {...this.springs, kick: {at: this.springs.kick.at, v: this.springs.kick.v + 9 * power}}
	}

	private carry(bone: number, f: Frame) {
		this.bones.set([...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.at, 1], bone * 16)
	}

	private begin(act: Act) {
		const was = this.act.name
		if (act.name === 'run' && was !== 'run') {
			this.gait = {...this.gait, phase: was === 'idle' ? stride(1).stands * 0.75 : this.gait.phase, since: 0}
		}
		if (was === 'run' && act.name === 'idle' && len(this.speed) > 3.2) this.gait = {...this.gait, stopped: 0}
		if (was === 'run' && act.name === 'air') {
			this.gait = {...this.gait, isFlipped: this.gait.phase > 0.25 && this.gait.phase < 0.75}
		}
		if (Array.contains(ALOFT, was) && !Array.contains(ALOFT, act.name)) {
			this.springs = {
				...this.springs,
				drop: {at: this.springs.drop.at, v: this.springs.drop.v - clamp(-this.speed[1] * 0.35, 0.8, 5.5)}
			}
		}
	}

	private walk(act: Act, place: Place) {
		const going = Option.match(this.last, {
			onNone: Function.constant(0),
			onSome: last => Math.hypot(place.at[0] - last.at[0], place.at[2] - last.at[2])
		})
		const due = act.speed * place.dt
		const isRunning = act.name === 'run'
		// How far he really went, unless that cannot be a step.
		const far = going > due * 0.4 && going < due * 1.6 + 0.02 ? going : due
		this.gait = {...this.gait, since: this.gait.since + place.dt, stopped: this.gait.stopped + place.dt}
		this.gait = {...this.gait, phase: (this.gait.phase + (isRunning ? far / stride(act.speed).long : 0)) % 1}
	}

	// Takes the pose; what he was in before fades out.
	private settle(act: Act, dt: number) {
		const isFresh = this.act.name !== act.name || act.t < this.act.t - 0.02
		const stand = pose(act, this.gait)
		const isFirst = Option.isNone(this.last)
		const decay = Math.exp(-quickOf(act.name) * dt)
		const off = Record.map(BASE, (_, key) => {
			if (isFirst) return 0
			if (!isFresh) return this.off[key] * decay
			const d = this.now[key] - stand.stance[key]
			return (key === 'S' || key === 'hY' ? wrap(d) : d) * decay
		})
		this.now = Record.map(BASE, (_, key) => stand.stance[key] + off[key])
		this.off = off
		this.act = act
		return stand
	}

	play(act: Act, place: Place) {
		if (this.act.name !== act.name) this.begin(act)
		this.walk(act, place)
		if (Option.exists(this.last, last => len(sub(place.at, last.at)) > 2.2)) {
			this.last = Option.none()
			this.cape.reset()
			this.feet.reset()
		}
		const stand = this.settle(act, place.dt)
		const drop = sprung(this.springs.drop, SPRINGS.drop, place.dt)
		this.springs = {
			drop: {at: clamp(drop.at, -0.17, 0.03), v: drop.v},
			kick: sprung(this.springs.kick, SPRINGS.kick, place.dt)
		}
		this.build(stand, place)
	}

	// How he goes and turns.
	private sense(place: Place) {
		const looks = place.yaw + this.now.hY + this.now.cY * 0.6
		Option.map(this.last, last => {
			if (place.dt < 1e-4) return
			this.speed = mix(this.speed, shorter(mul(sub(place.at, last.at), 1 / place.dt), 40), 1 - Math.exp(-18 * place.dt))
			this.turn = damp(this.turn, clamp(wrap(looks - last.looks) / place.dt, -16, 16), 20, place.dt)
		})
		return looks
	}

	private build(stand: Stand, place: Place) {
		const p = this.now
		const looks = this.sense(place)
		const root = facing(place.at, place.yaw)
		const drop = this.springs.drop.at * (stand.on[0] || stand.on[1] ? 1 : 0)
		const high = p.hy * 1.08 + drop
		const jolt = {drop: this.springs.drop.at, kick: this.springs.kick.at}
		const first = trunk(p, root, high, jolt)
		const tread = {
			dt: place.dt,
			ground: (x, z) => clamp(place.ground(x, z), place.at[1] - 0.4, place.at[1] + 0.4),
			isQuick: Array.contains(BRISK, this.act.name),
			isRunning: this.act.name === 'run',
			root,
			stance: p,
			stand,
			trunk: first,
			yaw: place.yaw
		} satisfies Tread
		const feet = this.feet.step(tread)
		const low = this.feet.sit(tread, feet)
		const sat = low > 0 ? trunk(p, root, high - low, jolt) : first
		const on = [stands(tread, 'L'), stands(tread, 'R')] as const
		const lift = sunk(p, sat, feet, on, place.at[1])
		const t: Trunk = {chest: moved(sat.chest, lift), head: moved(sat.head, lift), hips: moved(sat.hips, lift)}
		const legs = {
			L: legTo(p, t.hips, 'L', on[0] ? feet.L : add(feet.L, UP, lift)),
			R: legTo(p, t.hips, 'R', on[1] ? feet.R : add(feet.R, UP, lift))
		}
		// What the cape lies on.
		const bars = [
			bar(spot(t.chest, -0.085, 0.09), spot(t.chest, 0.085, 0.09), 0.15),
			bar(spot(t.chest, -0.05, -0.05), spot(t.chest, 0.05, -0.05), 0.128),
			bar(spot(t.hips, -0.055, -0.01), spot(t.hips, 0.055, -0.01), 0.135),
			bar(spot(t.hips, 0, 0.12), spot(t.chest, 0, 0), 0.105),
			...Array.flatMap(Side.literals, (side, i) => {
				const leg = legs[side]
				const d = unit(sub(leg[2], leg[1]))
				const below = add(leg[1], d, 0.1)
				return [
					bar(leg[0], leg[1], 0.112, 0.1),
					bar(leg[1], below, 0.12, 0.135),
					bar(below, leg[2], 0.135, 0.1),
					bar(leg[2], on[i] === true ? add(leg[2], UP, -0.02) : add(leg[2], d, 0.06), 0.115)
				]
			})
		]
		const free = this.hold(t, place)
		this.cape.step(place.dt, this.pull(t, free, place, looks), bars)
		const net = this.cape.rows(t.chest)
		this.give = {L: mul(this.give.L, Math.exp(-13 * place.dt)), R: mul(this.give.R, Math.exp(-13 * place.dt))}
		this.bow = mul(this.bow, Math.exp(-13 * place.dt))
		if (place.isNear) this.keepClear(t, net, place)
		const hold = this.hold(t, place)
		this.head = t.head.at
		this.carryShell(t, legs, hold, tread)
		this.dress(t, legs, hold, net)
		this.paint(hold, place)
	}

	private armTo(t: Trunk, side: Side, to: Vec3) {
		const way = wayOf(side)
		const pole = toward(t.chest, [way * 0.85, -0.45 + this.now.eb * 1.4, -0.45])
		return reach(
			placeBy(t.chest, [way * 0.198, 0.16, 0]),
			add(to, this.give[side]),
			// Upper arm, then forearm.
			0.285,
			0.265,
			add(pole, t.chest.x, way * len(this.give[side]) * 2)
		)
	}

	// Never into the ground: the blade lies flat before it does.
	private above(palm: Vec3, way: Vec3, ground: number) {
		const ends = WEAPON_BY_ID[this.held].drawn.ends
		return Array.reduce([ends[0], -ends[1]], way, (d: Vec3, l) => {
			const least = ground + 0.045
			if (l === 0 || palm[1] + d[1] * l >= least || palm[1] <= least) return d
			const y = (least - palm[1]) / l
			const wide = Math.hypot(d[0], d[2])
			const k = Math.sqrt(Number.max(0, 1 - y * y)) / (wide === 0 ? 1 : wide)
			return Tuple.make(d[0] * k, y, d[2] * k)
		})
	}

	private hold(t: Trunk, place: Place) {
		const p = this.now
		const right = this.armTo(t, 'R', placeBy(t.chest, [p.Rx * 1.1, p.Ry * 1.1 + 0.02, p.Rz * 1.1]))
		const palm = add(right[2], unit(sub(right[2], right[1])), 0.06)
		const wish = unit(add(toward(t.chest, [p.sx, p.sy, p.sz]), this.bow))
		const way = this.above(palm, wish, place.at[1])
		const free = placeBy(t.chest, [p.Lx * 1.1, p.Ly * 1.1 + 0.02, p.Lz * 1.1])
		const shoulder = placeBy(t.chest, [0.198, 0.16, 0])
		const onHilt = add(add(palm, way, -0.15), unit(sub(palm, shoulder)), -0.06)
		return {arms: {L: this.armTo(t, 'L', mix(free, onHilt, clamp(p.two))), R: right}, palm, way} satisfies Hold
	}

	private pull(t: Trunk, hold: Hold, place: Place, looks: number) {
		const p = this.now
		const back = mul(t.chest.z, -1)
		const lean = clamp(0.38 + 0.62 * smooth(0.1, 0.75, 1 - t.chest.y[1]))
		const down = unit(mix([0, -1, 0], mul(t.chest.y, -1), lean))
		const z = unit(across(back, down))
		const x = unit(across(across(t.chest.x, down), z))
		const gust = 0.5 + 0.5 * Math.sin(place.time * 0.9) * Math.sin(Number.increment(place.time * 0.37))
		const v = this.speed
		const hung = placeBy(t.chest, [0, 0.17, -0.15])
		const before = Option.filter(this.last, () => place.dt > 1e-4)
		const speed = Option.match(before, {onNone: () => NONE, onSome: last => mul(sub(hung, last.hung), 1 / place.dt)})
		const push = Option.match(before, {
			onNone: () => NONE,
			onSome: last => shorter(mul(sub(speed, last.speed), 1 / place.dt), 60)
		})
		this.last = Option.some({at: place.at, hung, looks, speed})
		return {
			ball: clamp(p.tuck),
			chest: t.chest,
			down,
			floor: place.at[1] - 0.5 * smooth(0.25, 0.8, t.chest.z[1]),
			pin: [pinned(t, hold.arms.L, 'L'), pinned(t, hold.arms.R, 'R')],
			push,
			spin: this.turn,
			wind: [
				1.3 * gust + 0.4 * Math.sin(place.time * 2.3) - v[0],
				0.3 * Math.sin(place.time * 2.9) - v[1] * (v[1] < 0 ? 2.4 : 1),
				0.5 * Math.sin(Number.increment(place.time * 1.9)) - v[2]
			],
			x,
			z
		} as const
	}

	// The hand goes aside.
	private armClear(t: Trunk, net: Net, hold: Hold, side: Side) {
		const arm = hold.arms[side]
		const f = unit(sub(arm[2], arm[1]))
		const out = mul(t.chest.x, wayOf(side))
		const ends = WEAPON_BY_ID[this.held].drawn.ends
		const worst = Array.reduce(
			[
				[arm[1], 0.07, 0.8],
				[add(arm[1], f, 0.08), 0.098, 1],
				[add(arm[1], f, 0.16), 0.112, 1],
				[add(arm[1], f, 0.23), 0.112, 1],
				[add(arm[2], f, 0.07), 0.1, 1],
				...(side === 'R' ? [[add(hold.palm, hold.way, -Number.min(ends[1], 0.2)), 0.045, 1] as const] : [])
			] satisfies readonly (readonly [Vec3, number, number])[],
			{deep: 0, most: 0, way: NONE},
			(best, point) =>
				Option.match(clearOf(net, point[0], point[1], out), {
					onNone: () => best,
					onSome: hit => {
						const most = Number.max(best.most, hit.deep)
						if (hit.deep < 0.002) return best
						return hit.deep * point[2] > best.deep
							? {deep: hit.deep * point[2], most, way: mul(hit.way, hit.deep * 1.15)}
							: {...best, most}
					}
				})
		)
		if (worst.deep > 0) this.give = {...this.give, [side]: pushed(this.give[side], worst.way, 0.42)}
		return worst.most > 0
	}

	// The blade turns away.
	private bladeClear(t: Trunk, net: Net, hold: Hold) {
		const drawn = WEAPON_BY_ID[this.held].drawn
		const out = mul(t.chest.x, -1)
		return pipe(
			[
				0.18,
				0.34,
				0.5,
				0.66,
				0.82,
				1,
				...(drawn.ends[1] > 0.25 && drawn.ends[1] < drawn.ends[0] ? [-0.45, -0.75, -1] : [])
			],
			Array.map(u => (u > 0 ? {least: 0.3, u: drawn.ends[0] * u} : {least: 0.2, u: drawn.ends[1] * u})),
			Array.reduce(false, (hits: boolean, at) =>
				pipe(
					clearOf(net, add(hold.palm, hold.way, at.u), 0.04, out),
					Option.filter(found => found.deep > 0.002),
					Option.match({
						onNone: () => hits,
						onSome: found => {
							const by = (found.deep / Number.max(at.least, Math.abs(at.u))) * 1.1
							this.bow = pushed(this.bow, mul(found.way, at.u < 0 ? -by : by), 1.2)
							return true
						}
					})
				)
			)
		)
	}

	private keepClear(t: Trunk, net: Net, place: Place) {
		for (const _ of PRESSES) {
			const hold = this.hold(t, place)
			const left = this.armClear(t, net, hold, 'L')
			const right = this.armClear(t, net, hold, 'R')
			const blade = this.bladeClear(t, net, hold)
			if (!left && !right && !blade) return
		}
	}

	private carryShell(t: Trunk, legs: Sided<Limb>, hold: Hold, tread: Tread) {
		this.carry(BONES.head, t.head)
		this.carry(BONES.chest, t.chest)
		this.carry(BONES.hips, t.hips)
		this.carry(BONES.skin, HOME)
		this.carry(BONES.foreL, foreOf(t.chest, hold.arms.L))
		this.carry(BONES.foreR, foreOf(t.chest, hold.arms.R))
		for (const side of Side.literals) {
			const shin = shinOf(t.hips, legs[side])
			this.carry(side === 'L' ? BONES.shinL : BONES.shinR, shin)
			this.carry(
				side === 'L' ? BONES.bootL : BONES.bootR,
				bootOf(this.feet.sole(tread, side), shin, legs[side][2], this.now.tuck)
			)
		}
		this.carryHands(t, hold)
	}

	private carryHands(t: Trunk, hold: Hold) {
		const cut = sub(hold.way, len(this.swung) === 0 ? hold.way : this.swung)
		this.swung = hold.way
		if (len(cut) > 0.02) this.edge = mix(this.edge, mul(unit(cut), -1), 0.5)
		// A roof over his head looks up.
		if (this.act.name === 'brace') this.edge = cross(UP, hold.way)
		const edge = across(this.edge, hold.way)
		const y = unit(len(edge) < 0.1 ? across(t.chest.y, hold.way) : edge)
		this.carry(BONES.tool, pointing(hold.palm, hold.way, y))
		const right = unit(sub(hold.arms.R[2], hold.arms.R[1]))
		const flat = across(right, hold.way)
		const z = unit(len(flat) < 0.25 ? across(toward(t.chest, [-0.3, -0.2, 1]), hold.way) : flat)
		this.carry(BONES.handR, {at: hold.palm, x: cross(hold.way, z), y: hold.way, z})
		const left = unit(sub(hold.arms.L[2], hold.arms.L[1]))
		const isTwo = this.now.two > 0.5
		this.hasFist = isTwo || this.now.grip > 0.5
		if (isTwo) {
			const q = unit(across(left, hold.way))
			this.carry(BONES.handL, {at: add(hold.palm, hold.way, -0.15), x: cross(hold.way, q), y: hold.way, z: q})
			return
		}
		const thumb = unit(across(toward(t.chest, [-0.35, 0.3, 1]), left))
		this.carry(BONES.handL, {at: add(hold.arms.L[2], left, 0.055), x: cross(thumb, left), y: thumb, z: left})
	}

	private dress(t: Trunk, legs: Sided<Limb>, hold: Hold, net: Net) {
		this.cut.begin()
		dressLimbs(this.cut, t, legs, hold.arms)
		dressCape(this.cut, net, t, this.friend)
		this.mesh.send([this.cut.faces])
		this.pens.send(this.cut.strokes)
	}

	private paint(hold: Hold, place: Place) {
		const long = WEAPON_BY_ID[this.held].drawn.ends[0]
		this.trail.step(
			place.time,
			swings(this.act) && long > 0 ? Option.some({at: hold.palm, way: hold.way}) : Option.none(),
			[long * 0.66, long * 1.03],
			place.at[1] + 0.02
		)
	}

	dispose() {
		this.mesh.dispose()
		this.pens.dispose()
		this.trail.dispose()
	}
}

// The blot's looks: ink that wants to be somebody. It found one block of somebody else and wears it as a hat, and the hat is always a moment behind it. Everything it feels is in its outline: it pulls itself back like a bowstring before it leaps, and is a puddle when it has missed.
import {Array, Function, Number, Option, Schema, Tuple} from 'effect'

import {Cut} from './cut.ts'
import {forged} from './forge.ts'
import {joint} from './joint.ts'
import type {Actor, Puppet} from './puppet.ts'
import {carried} from './shell.ts'
import {turned} from './skeleton.ts'

import {Mesh, Model, Pens} from '#looks/model.ts'
import type {Foe} from '#rules/foe.ts'
import {add, clamp, damp, forRange, len, lerp, mix, mul, smooth, sub} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {HOME} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const NONE: Vec3 = [0, 0, 0]
const INKY: Vec3 = [0.62, 0.52, 0.86]
const LOUD: Vec3 = [1, 0.27, 0.09]
const HATS = ['shard', 'hand', 'boot', 'lantern'] as const
const COLUMNS = 12
const WIDE = 0.44
const BIG = 1.35
const BONES = {eyes: 1, hat: 0, skin: 2} as const
// How long a dead one lies there, and how long its ink stays wet.
const LIES = 6
const WET = 0.3
// How high and how wide, from the ground up.
const SHAPE = [
	[0, 0.66],
	[0.09, 0.93],
	[0.27, 1.02],
	[0.46, 0.97],
	[0.64, 0.8],
	[0.8, 0.55],
	[0.93, 0.27],
	[1, 0.03]
] as const
const TUFTS = [
	[0.25, -0.05, 0.19],
	[-0.25, -0.07, 0.15]
] as const
// How deep the hat sits.
const SITS = [0.05, 0.03, 0.05, 0.1] as const
const CALM = {back: 0, flat: 0, h: 1, long: 0, w: 1}
const TAU = Math.PI * 2

// Across and ahead: the ways along the ground.
const Level = Schema.Literals([0, 2])

// back: the top leans away from you; long: drawn out behind it; flat: a puddle.
type Form = {
	readonly back: number
	readonly flat: number
	readonly h: number
	readonly long: number
	readonly w: number
}
type Hat = {readonly at: Vec3; readonly tilt: number; readonly tiltV: number; readonly v: Vec3}
type Seen = {readonly at: Vec3; readonly isDead: boolean; readonly t: number; readonly yaw: number}
type Spot = (x: number, y: number, z: number) => Vec3

// What its body wants, and how soon it is there.
function wish(foe: Foe, seen: Seen) {
	if (seen.isDead) {
		const k = clamp(seen.t / 0.28)
		return Tuple.make({...CALM, flat: 1, h: 0.22 * (1 - k), w: 1.3 + 0.5 * k} satisfies Form, 50)
	}
	const calm: Form = {...CALM, h: 1 + foe.squashed, w: 1 - foe.squashed * 0.55}
	if (foe.s === 'tell') {
		const k = smooth(0, 0.5, seen.t)
		const q = seen.t > 0.6 ? 1 : 0
		return Tuple.make(
			{
				...calm,
				back: 0.42 * k + 0.1 * q,
				h: lerp(1, 0.86, k) - 0.16 * q,
				w: 1 + 0.1 * k + 0.12 * q + 0.02 * Math.sin(seen.t * 70) * k
			} satisfies Form,
			16
		)
	}
	if (foe.s === 'leap') return Tuple.make({back: -0.16, flat: 0, h: 0.8, long: 0.75, w: 0.88} satisfies Form, 40)
	if (foe.s === 'flat') {
		return Tuple.make({...calm, flat: 1 - smooth(0.62, 1.02, seen.t) * 0.6, h: 0.3, w: 1.24} satisfies Form, 34)
	}
	if (foe.s === 'dazed') return Tuple.make({...calm, back: 0.16 * Math.sin(seen.t * 8), h: 0.9} satisfies Form, 22)
	if (foe.s === 'hurt') return Tuple.make({...calm, back: 0.3 * (1 - clamp(seen.t / 0.4))} satisfies Form, 22)
	if (foe.s === 'hop') {
		return Tuple.make(
			{
				...calm,
				back: 0.05 * clamp(foe.vy, -2, 2),
				h: 1 + clamp(foe.vy * 0.05, -0.16, 0.22),
				w: 1 - clamp(foe.vy * 0.03, -0.1, 0.12)
			} satisfies Form,
			22
		)
	}
	return Tuple.make(calm, 22)
}

export class BlotKit {
	readonly hats: readonly Model[]
	readonly white: Model
	readonly hot: Model

	constructor(gl: WebGL2RenderingContext, bytes: ArrayBuffer) {
		const parts = forged(bytes, HATS)
		this.hats = Array.map(HATS, name => new Model(gl, carried(BONES.hat, parts(name).pour)))
		function eyes(tint: Vec3, k: number) {
			return new Model(
				gl,
				carried(BONES.eyes, pile => {
					for (const side of [-1, 1]) pile.ball(side * 0.155, 0, 0, 0.088 * k, {line: false, sq: 1.45, tint})
				})
			)
		}
		this.white = eyes([1.35, 1.32, 1.22], 1)
		this.hot = eyes([1.45, 0.3, 0.08], 1.15)
	}

	dispose() {
		for (const model of [...this.hats, this.white, this.hot]) model.dispose()
	}
}

export class BlotFigure implements Actor {
	readonly bones = new Float32Array(16 * 32)
	private readonly kit: BlotKit
	readonly mesh: Mesh
	readonly pens: Pens
	private readonly cut = new Cut(BONES.skin)
	private form = CALM
	private hat: Option.Option<Hat> = Option.none()
	private seen: Seen = {at: NONE, isDead: true, t: LIES, yaw: 0}
	private speed = NONE
	private tuft = NONE
	private kind = 0
	private isHot = false

	constructor(gl: WebGL2RenderingContext, kit: BlotKit) {
		this.kit = kit
		this.mesh = new Mesh(gl, 'moving')
		this.pens = new Pens(gl, 'moving')
	}

	puppets() {
		if (this.seen.isDead && this.seen.t >= LIES) return []
		const isWet = !this.seen.isDead || this.seen.t < WET
		const eyes = this.isHot ? this.kit.hot : this.kit.white
		return [
			{
				bones: this.bones,
				glows: this.seen.isDead ? [] : [eyes],
				loud: LOUD,
				pieces: [...Array.fromNullishOr(this.kit.hats[this.kind]), ...(isWet ? [this] : [])]
			} satisfies Puppet
		]
	}

	private carry(bone: number, f: Frame, size: Vec3) {
		this.bones.set([...mul(f.x, size[0]), 0, ...mul(f.y, size[1]), 0, ...mul(f.z, size[2]), 0, ...f.at, 1], bone * 16)
	}

	// Where it is, also while it only lies there any more.
	private sense(foe: Foe, dt: number) {
		if (!foe.isHere) {
			this.seen = this.seen.isDead ? {...this.seen, t: this.seen.t + dt} : {...this.seen, isDead: true, t: 0}
			return false
		}
		const at: Vec3 = [foe.x, foe.y, foe.z]
		const isNew = this.seen.isDead || len(sub(at, this.seen.at)) > 3
		if (isNew) {
			this.speed = NONE
			this.hat = Option.none()
			this.kind = foe.id % HATS.length
		} else if (dt > 1e-4) {
			this.speed = mix(this.speed, mul(sub(at, this.seen.at), 1 / dt), 1 - Math.exp(-14 * dt))
		}
		this.seen = {at, isDead: false, t: foe.t, yaw: foe.yaw}
		return isNew
	}

	show(foe: Foe, time: number, step: number) {
		const dt = clamp(step, 0, 0.1)
		const isNew = this.sense(foe, dt)
		const seen = this.seen
		if (seen.isDead && seen.t >= LIES) return
		const wanted = wish(foe, seen)
		const k = isNew ? 1 : 1 - Math.exp(-wanted[1] * dt)
		this.form = {
			back: lerp(this.form.back, wanted[0].back, k),
			flat: lerp(this.form.flat, wanted[0].flat, k),
			h: lerp(this.form.h, wanted[0].h, k),
			long: lerp(this.form.long, wanted[0].long, k),
			w: lerp(this.form.w, wanted[0].w, k)
		}
		const high = 0.8 * this.form.h
		const isTumbling = !seen.isDead && foe.s === 'dazed' && !foe.ground
		const isBall = isTumbling || (!seen.isDead && foe.s === 'leap')
		const roll = isTumbling ? -seen.t * 11 : 0
		const c = Math.cos(seen.yaw)
		const s = Math.sin(seen.yaw)
		function at(x: number, y: number, z: number) {
			const q = y - high * 0.5
			const up = high * 0.5 + q * Math.cos(roll) - z * Math.sin(roll)
			const ahead = q * Math.sin(roll) + z * Math.cos(roll)
			return add(seen.at, [x * c + ahead * s, up, ahead * c - x * s])
		}
		this.cut.begin()
		this.carry(BONES.skin, HOME, [1, 1, 1])
		if (!seen.isDead || seen.t < WET) {
			this.showBody(at, {high, id: foe.id, lift: isBall ? 0.1 : 0, time})
			this.showTufts(at, {dt, high, time})
		}
		this.mesh.send([this.cut.faces])
		this.pens.send(this.cut.strokes)
		this.showEyes(foe, at, {high, roll, time})
		this.showHat(foe, at, {dt, high, isBall})
	}

	private lean(v: number) {
		return -this.form.back * v ** 1.6
	}

	private showBody(
		at: Spot,
		now: {readonly high: number; readonly id: number; readonly lift: number; readonly time: number}
	) {
		const f = this.form
		const wobble = 0.03 + 0.05 * f.flat
		const rings = Array.map(SHAPE, (row, i) =>
			Array.makeBy(COLUMNS, j => {
				const a = (-(j + 0.5 * (i % 2)) / COLUMNS) * TAU
				const spike = i < 3 ? f.flat * ([0.42, 0.02, 0.16][j % 3] ?? 0) * (1 - i / 3) : 0
				const shiver = wobble * Math.sin(a * 3 + now.time * 4 + row[0] * 5 + now.id) * (1 - row[0])
				const r = WIDE * f.w * row[1] * (1 + spike + shiver)
				const z = Math.sin(a) * r
				return at(
					Math.cos(a) * r,
					0.01 + row[0] * now.high + now.lift * (1 - row[0]),
					(z < 0 ? z * (1 + f.long * (1.1 - row[0] * 0.4)) : z) + this.lean(row[0])
				)
			})
		)
		this.cut.sheet(rings, {
			fold: Function.constant(-1.3),
			foot: false,
			head: f.flat > 0.4,
			rim: 1.5,
			row: -1.3,
			tint: INKY,
			uv: (i, j) => [0.65 + (j / COLUMNS) * 0.45, 1.94 + (i / 8) * 0.42],
			wrap: true
		})
	}

	// Two tufts like ears, dragged along by whatever it does.
	private showTufts(at: Spot, now: {readonly dt: number; readonly high: number; readonly time: number}) {
		const f = this.form
		this.tuft = mix(
			this.tuft,
			[-this.speed[0] * 0.045, -this.speed[1] * 0.035, -this.speed[2] * 0.045],
			1 - Math.exp(-12 * now.dt)
		)
		if (this.seen.isDead || f.flat >= 0.7) return
		const c = Math.cos(this.seen.yaw)
		const s = Math.sin(this.seen.yaw)
		Array.forEach(TUFTS, (row, i) => {
			const x = row[0]
			const z = row[1]
			const l = row[2] * (1 - f.flat)
			const out: Vec3 = [x * c + z * s, 0, z * c - x * s]
			const root = at(x * f.w, 0.74 * now.high, z + this.lean(0.74))
			const middle = add(add(add(root, out, 0.4), [0, l * 0.7, 0]), this.tuft, 0.35)
			const tip = add(add(add(middle, out, 0.75), [0.02 * Math.sin(now.time * 5 + i), l * 0.75, 0]), this.tuft, 0.75)
			joint(
				this.cut,
				[
					[root, 0.085],
					[middle, 0.055],
					[tip, 0.008]
				],
				[c, 0, -s],
				{n: 5, tint: INKY}
			)
		})
	}

	// White, red when it means it, a line when it cannot.
	private showEyes(foe: Foe, at: Spot, now: {readonly high: number; readonly roll: number; readonly time: number}) {
		const f = this.form
		const isShut =
			foe.s === 'dazed' ||
			foe.s === 'hurt' ||
			(foe.s === 'flat' && this.seen.t > 0.08 && this.seen.t < 0.7) ||
			(now.time * 0.9 + foe.id * 1.7) % 3.3 < 0.11
		this.isHot = foe.s === 'leap' || (foe.s === 'tell' && this.seen.t > 0.1)
		const isFlat = f.flat > 0.5
		const y = this.isHot ? 0.5 : 0.6
		const wide = WIDE * f.w * lerp(0.97, 0.8, (y - 0.46) / 0.18)
		const gaze = this.isHot ? 0 : 0.03 * Math.sin(now.time * 0.7 + foe.id)
		const spot = isFlat ? at(0, now.high * 0.98 + 0.012, 0.06) : at(gaze, y * now.high, wide * 0.985 + this.lean(y))
		const pitch = isFlat ? 0.25 - Math.PI / 2 : now.roll - 0.32 - f.back * 0.7
		const open = this.isHot ? 0.72 : 1
		this.carry(BONES.eyes, turned(spot, this.seen.yaw, pitch, 0), [lerp(1, 1.15, f.flat), isShut ? 0.14 : open, 0.3])
	}

	// The hat rides on a spring; when its ink is gone it falls and lies there.
	private showHat(foe: Foe, at: Spot, now: {readonly dt: number; readonly high: number; readonly isBall: boolean}) {
		const top = at(0, (0.95 - (SITS[this.kind] ?? 0)) * now.high, this.lean(0.93) - 0.02)
		const n = Number.max(1, Math.ceil(now.dt / 0.008))
		const start = Option.getOrElse(this.hat, () => ({at: top, tilt: 0, tiltV: 0, v: NONE}) satisfies Hat)
		this.hat = Option.some(start)
		forRange(0, n, 1, () => {
			this.hat = Option.map(this.hat, hat =>
				this.seen.isDead ? this.falls(hat, now.dt / n) : this.rides(hat, top, now.dt / n)
			)
		})
		const hat = Option.getOrElse(this.hat, () => start)
		this.carry(
			BONES.hat,
			turned(
				hat.at,
				this.seen.yaw + (this.kind === 0 ? 0.35 : 0),
				hat.tilt + (now.isBall ? 0.25 : 0),
				0.1 * Math.sin(foe.id * 2.4)
			),
			[BIG, BIG, BIG]
		)
	}

	private falls(hat: Hat, dt: number) {
		const v: Vec3 = [hat.v[0], hat.v[1] - 16 * dt, hat.v[2]]
		const p = add(hat.at, v, dt)
		const low = this.seen.at[1] + 0.04
		const tilt = damp(hat.tilt, 0.5, 4, dt)
		if (p[1] >= low) return {...hat, at: p, tilt, v} satisfies Hat
		return {
			...hat,
			at: [p[0], low, p[2]],
			tilt,
			v: [v[0] * 0.7, Math.abs(v[1]) > 1 ? -v[1] * 0.35 : 0, v[2] * 0.7]
		} satisfies Hat
	}

	private rides(hat: Hat, top: Vec3, dt: number) {
		const s = this.speed
		function flat(axis: typeof Level.Type) {
			return hat.v[axis] + ((top[axis] - hat.at[axis]) * 700 - hat.v[axis] * 34 + s[axis] * 26) * dt
		}
		const lift = hat.at[1] > top[1] + 0.004 ? -19 : (top[1] - hat.at[1]) * 1500 - (hat.v[1] - s[1]) * 40
		const v: Vec3 = [flat(0), hat.v[1] + lift * dt, flat(2)]
		const p = add(hat.at, v, dt)
		const isUnder = p[1] < top[1] - 0.01
		function held(axis: typeof Level.Type) {
			return clamp(p[axis], top[axis] - 0.1, top[axis] + 0.1)
		}
		const y = clamp(p[1], top[1] - 0.01, top[1] + 0.34)
		const want = -this.form.back * 0.8 + (y - top[1]) * 0.9
		const tiltV = hat.tiltV + ((want - hat.tilt) * 160 - hat.tiltV * 11) * dt
		return {
			at: [held(0), y, held(2)],
			tilt: hat.tilt + tiltV * dt,
			tiltV,
			v: isUnder ? [v[0], Number.max(v[1], s[1]), v[2]] : v
		} satisfies Hat
	}

	dispose() {
		this.mesh.dispose()
		this.pens.dispose()
	}
}

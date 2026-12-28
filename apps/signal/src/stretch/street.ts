// The mesh contains each part at rest in world space. Rotate about its own
// joint, carrying that joint with the parent before applying the local turn.
import {Array, Number, Tuple} from 'effect'

import type {MotionRow} from '#render/pack.ts'
import {atNum, clamp, ease, forRange, larger, lerp, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const HIDDEN = new Float32Array(12)

function angle(a: number) {
	return Math.atan2(Math.sin(a), Math.cos(a))
}

class Resident {
	private readonly parts: Float32Array
	private readonly k: number
	private readonly size: number
	private readonly kind: string
	private readonly x: number
	private readonly y: number
	private readonly z: number
	private readonly r: number
	private readonly carry: boolean
	private readonly seat: Vec3
	private readonly hang: number
	private readonly reach: number
	private px: number
	private py: number
	private pz: number
	private yaw: number
	private look = 0
	constructor(poses: Float32Array, actor: MotionRow) {
		const base = atNum(actor.row, 0) * 12
		this.parts = poses.subarray(base, base + 12 * atNum(actor.row, 6))
		this.kind = actor.name
		this.x = atNum(actor.row, 1)
		this.y = atNum(actor.row, 2)
		this.z = atNum(actor.row, 3)
		this.r = atNum(actor.row, 4)
		this.size = atNum(actor.row, 5)
		this.k = atNum(actor.row, 7)
		this.hang = this.y + atNum(actor.row, 8)
		this.seat = [atNum(actor.row, 9), atNum(actor.row, 10), atNum(actor.row, 11)]
		this.carry = atNum(actor.row, 12) > 0
		this.px = this.x
		this.py = this.y
		this.pz = this.z
		this.yaw = this.r
		this.reach = actor.name === 'swallow' ? 90 : 40
		if (actor.name === 'pigeon') this.reach = 60
	}

	private joint(
		i: number,
		x: number,
		y: number,
		z: number,
		yaw: number,
		turn: {
			readonly flap?: number
			readonly pitch?: number
			readonly pivot?: Vec3
			readonly roll?: number
			readonly scale?: number
			readonly twist?: number
			readonly yaw?: number
		} = {}
	) {
		const pitch = turn.pitch ?? 0
		const roll = turn.roll ?? 0
		const flap = turn.flap ?? 0
		const twist = turn.twist ?? 0
		const scale = turn.scale ?? 1
		const [u, v, w] = turn.pivot ?? [0, 0, 0]
		const qx = u * this.size
		const qy = v * this.size
		const qz = w * this.size
		const rootX = Math.cos(yaw)
		const rootZ = Math.sin(yaw)
		const tx =
			x +
			(rootX * Math.cos(roll) + rootZ * Math.sin(pitch) * Math.sin(roll)) * qx +
			(rootZ * Math.sin(pitch) * Math.cos(roll) - rootX * Math.sin(roll)) * qy +
			rootZ * Math.cos(pitch) * qz
		const ty = y + Math.cos(pitch) * Math.sin(roll) * qx + Math.cos(pitch) * Math.cos(roll) * qy - Math.sin(pitch) * qz
		const tz =
			z +
			(rootX * Math.sin(pitch) * Math.sin(roll) - rootZ * Math.cos(roll)) * qx +
			(rootZ * Math.sin(roll) + rootX * Math.sin(pitch) * Math.cos(roll)) * qy +
			rootX * Math.cos(pitch) * qz
		// A turn of the head rotates the muzzle, not the socket in the neck.
		const a = Math.cos(yaw + (turn.yaw ?? 0))
		const b = Math.sin(yaw + (turn.yaw ?? 0))
		const c = Math.cos(pitch + flap)
		const d = Math.sin(pitch + flap)
		const e = Math.cos(roll + twist)
		const f = Math.sin(roll + twist)
		const C = Math.cos(this.r)
		const S = Math.sin(this.r)
		const xx = a * e + b * d * f
		const zx = a * d * f - b * e
		const X = this.x + C * qx + S * qz
		const Y = this.y + qy
		const Z = this.z - S * qx + C * qz

		const n = i * 12
		this.parts[n] = scale * (xx * C + b * c * S)
		this.parts[Number.increment(n)] = scale * (b * d * e - a * f)
		this.parts[n + 2] = scale * (b * c * C - xx * S)
		this.parts[n + 4] = scale * (c * f * C - d * S)
		this.parts[n + 5] = scale * c * e
		this.parts[n + 6] = scale * (-d * C - c * f * S)
		this.parts[n + 8] = scale * (zx * C + a * c * S)
		this.parts[n + 9] = scale * (b * f + a * d * e)
		this.parts[n + 10] = scale * (a * c * C - zx * S)
		this.parts[n + 3] =
			tx - atNum(this.parts, n) * X - atNum(this.parts, Number.increment(n)) * Y - atNum(this.parts, n + 2) * Z
		this.parts[n + 7] = ty - atNum(this.parts, n + 4) * X - atNum(this.parts, n + 5) * Y - atNum(this.parts, n + 6) * Z
		this.parts[n + 11] =
			tz - atNum(this.parts, n + 8) * X - atNum(this.parts, n + 9) * Y - atNum(this.parts, n + 10) * Z
	}

	private lantern(t: number) {
		const b = 0.068 * Math.sin(t * 2.5 + this.k * 1.72)

		this.parts[0] = Math.cos(b)
		this.parts[1] = -Math.sin(b)
		this.parts[4] = Math.sin(b)
		this.parts[5] = Math.cos(b)
		this.parts[3] = this.x - atNum(this.parts, 0) * this.x - atNum(this.parts, 1) * this.hang
		this.parts[7] = this.hang - atNum(this.parts, 4) * this.x - atNum(this.parts, 5) * this.hang
		for (const i of [12, 24, 36, 48]) this.parts.copyWithin(i, 0, 12)
	}

	private pigeon(t: number) {
		const s = 1.94 * this.k
		const c = (t * 0.23 + this.k * 0.37) % 1
		const w = 0.34 * (c < 0.42 ? ease(c / 0.42) : 1 - ease((c - 0.55) / 0.42))
		const moving = c < 0.42 || (c > 0.55 && c < 0.97)
		const yaw = this.r + 0.5 * Math.sin(t * 0.31 + s)
		const peck = moving ? 0 : ease(Math.sin(t * 2.6 + s) * 2.2 - 0.7) * (0.75 + 0.25 * Math.abs(Math.sin(t * 13)))
		const nod = (moving ? 0.018 * Math.sin(t * 19 + s) : 0) + 0.02 * peck
		this.px = this.x + Math.sin(this.r) * w
		this.pz = this.z + Math.cos(this.r) * w
		for (const i of [0, 2, 3]) this.joint(i, this.px, this.y, this.pz, yaw, {pitch: 0.42 * peck})
		const look = moving ? 0 : (1 - peck) * 0.6 * Math.sin(t * 0.9 + s * 2)
		this.joint(1, this.px + Math.sin(yaw) * nod, this.y - 0.055 * peck, this.pz + Math.cos(yaw) * nod, yaw + look, {
			flap: 1.05 * peck,
			pitch: 0.42 * peck,
			pivot: [0, 0.22, 0.05]
		})
		this.parts.set(HIDDEN, 48)
		this.parts.set(HIDDEN, 60)
		const foot = moving ? Math.sin(t * 19) : 0
		this.joint(6, this.px, this.y + 0.008 * Math.abs(foot), this.pz, yaw, {flap: 0.3 * foot, pivot: [0, 0.14, 0]})
	}

	private cat(t: number, eye: Vec3) {
		const s = t + this.k * 2.42
		const dx = eye[0] - this.x
		const dz = eye[2] - this.z
		const look =
			Math.hypot(dx, dz) < 14 ? angle(Math.atan2(dx, dz) - this.r) : 0.7 * Math.sin(s * 0.43) + 0.3 * Math.sin(s * 1.1)
		this.look = lerp(this.look, clamp(look, -1.35, 1.35), 0.08)
		this.joint(0, this.x, this.y, this.z, this.r, {scale: 1 + 0.012 * Math.sin(s * 2.6)})
		this.joint(1, this.x, this.y, this.z, this.r, {
			flap: 0.05 * Math.sin(s * 0.7),
			pivot: [0, 0.37, 0.025],
			yaw: this.look
		})
		this.joint(2, this.x, this.y, this.z, this.r, {
			pivot: [0.02, 0.05, -0.19],
			yaw: 0.16 * larger(0, Math.sin(s * 1.9)) ** 4 * Math.sin(s * 9)
		})
		for (const i of [3, 4, 5, 6]) this.parts.set(HIDDEN, i * 12)
	}

	private dog(t: number, dt: number, hero: Vec3) {
		const near = Math.hypot(hero[0] - this.x, hero[2] - this.z) < 7
		const want = angle(Math.atan2(hero[0] - this.x, hero[2] - this.z) - this.r)
		this.look = lerp(this.look, clamp(want, -1.1, 1.1), dt * 5)
		this.joint(0, this.x, this.y, this.z, this.r)
		this.joint(1, this.x, this.y, this.z, this.r, {
			flap: 0.05 * Math.sin(t * 1.3 + this.k),
			pivot: [0, 0.6, 0.33],
			yaw: this.look * 0.8
		})
		for (const i of [2, 3]) this.joint(i, this.x, this.y, this.z, this.r, {pivot: [0, 0.36, 0]})
		this.joint(4, this.x, this.y, this.z, this.r, {
			pivot: [0, 0.46, -0.29],
			twist: (near ? 0.55 : 0.12) * Math.sin(t * (near ? 17 : 3))
		})
	}

	private walk(x: number, y: number, z: number, speed: number, dt: number) {
		const dx = x - this.px
		const dz = z - this.pz
		const d = Math.hypot(dx, dz)
		const m = smaller(d, speed * dt)
		if (d > 0.0001) {
			this.px += (dx / d) * m
			this.pz += (dz / d) * m
			this.yaw += angle(Math.atan2(dx, dz) - this.yaw) * (dt * 9)
		}
		this.py = lerp(this.py, y, dt * 9)
		return d - m > 0.02
	}

	private crab(t: number, dt: number) {
		const s = t * 0.37 + this.k * 0.61
		const a = Math.floor(s) * 2.4 + this.k
		const go = s % 1 < 0.3
		if (go) this.walk(this.x + 0.55 * Math.sin(a), this.y, this.z + 0.55 * Math.cos(a), 0.5, dt)
		const up = 0.18 * larger(0, Math.sin(t * 2 + this.k)) ** 8
		const yaw = this.yaw + Math.PI / 2
		const g = t * 31
		const y = this.py + (go ? 0.006 * Math.abs(Math.sin(g)) : 0)
		this.joint(0, this.px, y, this.pz, yaw, {pitch: -0.2 * up})
		for (const i of [0, 1]) {
			this.joint(Number.increment(i), this.px, y, this.pz, yaw, {
				flap: go ? 0.25 * Math.sin(g + i * 2) : 0,
				pivot: [0, 0.06, 0],
				twist: go ? 0.18 * Math.sin(g * 1.1 + i * 3) : 0
			})
			this.joint(i + 3, this.px, y, this.pz, yaw, {
				flap: -1.1 * up,
				pivot: [Number.decrement(i * 2) * 0.07, 0.065, 0.04]
			})
		}
	}

	private swallow(t: number) {
		const k = this.k
		const a = t * (0.52 + 0.07 * Math.sin(k * 1.7)) + k * 2.4
		const r = 9 + 4 * Math.sin(k * 2.1)
		const arc = (q: number) =>
			Tuple.make(
				this.x + r * Math.sin(q) + 3 * Math.sin(2.3 * q + k),
				this.y + 2.4 * Math.sin(q * 1.7 + k) - 1.9 * larger(0, Math.sin(q * 0.61 + k)) ** 6,
				this.z + r * 0.72 * Math.cos(q) + 2.4 * Math.cos(1.9 * q)
			)
		const [x, y, z] = arc(a)
		const [X, Y, Z] = arc(a + 0.03)
		this.px = x
		this.py = y
		this.pz = z
		const yaw = Math.atan2(X - x, Z - z)
		const pitch = -Math.atan2(Y - y, Math.hypot(X - x, Z - z))
		const roll = -0.75 * Math.sin(a * 1.3 + k)
		const beat = Math.sin(t * 0.9 + k * 2) > -0.1 ? 0.75 * Math.sin(t * 46 + k) : 0.12
		this.joint(0, x, y, z, yaw, {pitch, roll})
		for (const side of [-1, 1]) {
			this.joint(side < 0 ? 1 : 2, x, y, z, yaw, {pitch, pivot: [side * 0.015, 0.01, 0.02], roll, twist: side * beat})
		}
	}

	private shade(t: number, dt: number, hero: Vec3) {
		const s = t + this.k * 2.42
		const going = Math.sin(t * 0.21 + this.k) > 0
		const busy =
			this.carry &&
			this.walk(going ? this.seat[0] : this.x, going ? this.seat[1] : this.y, going ? this.seat[2] : this.z, 0.55, dt)
		if (!busy) {
			const dx = hero[0] - this.px
			const dz = hero[2] - this.pz
			const target = Math.hypot(dx, dz) < 12 ? Math.atan2(dx, dz) : this.r + 0.6 * Math.sin(s * 0.4)
			this.yaw += angle(target - this.yaw) * (dt * 4)
		}
		const y = this.py + (busy ? 0.05 * Math.abs(Math.sin(t * 15)) : 0.008 * Math.abs(Math.sin(3 * s)))
		const lean = busy ? 0.16 * Math.sin(t * 15) : 0.06 * Math.sin(s * 1.37)
		this.joint(0, this.px, y, this.pz, this.yaw, {
			pitch: busy ? 0.12 : 0,
			roll: lean,
			scale: 1 + 0.018 * Math.sin(s * 2.3)
		})
		if (Math.sin(s * 2.18) > 0.992) this.parts.set(HIDDEN, 12)
		else this.parts.copyWithin(12, 0, 12)
	}

	step(t: number, dt: number, eye: Vec3, hero: Vec3) {
		if (this.kind === 'lantern') {
			this.lantern(t)
			return
		}
		if (Math.hypot(this.px - eye[0], this.py - eye[1], this.pz - eye[2]) > this.reach) {
			forRange(0, this.parts.length, i => {
				this.parts[i] = 0
			})
			return
		}
		if (this.kind === 'cat') {
			this.cat(t, eye)
			return
		}
		if (this.kind === 'dog') {
			this.dog(t, dt, hero)
			return
		}
		if (this.kind === 'crab') {
			this.crab(t, dt)
			return
		}
		if (this.kind === 'shade') {
			this.shade(t, dt, hero)
			return
		}
		if (this.kind === 'pigeon') {
			this.pigeon(t)
			return
		}
		this.swallow(t)
	}
}

export function street(poses: Float32Array, actors: readonly MotionRow[]) {
	const residents = Array.map(actors, a => new Resident(poses, a))
	const clock = {last: 0}
	return (t: number, eye: Vec3, hero: Vec3) => {
		const dt = clamp(t - clock.last, 0, 0.1)
		clock.last = t
		for (const resident of residents) resident.step(t, dt, eye, hero)
	}
}

// The foundry's light, worked out before anybody plays: a low sun through gaps, a violet sky, the river of iron below, and lamps.
import {Array, Function, Number, Tuple} from 'effect'

import {WEAR} from './foundry-clay.ts'
import {dot} from './foundry-faces.ts'
import {Tracer, vectorAt} from './foundry-tracer.ts'
import type {Tree} from './foundry-tracer.ts'
import {RIGHT, UP, add, cross, scaled, unit} from './vectors.ts'

import {clamp, forRange, lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SUN: Vec3 = [0.5015, 0.6018, -0.6219]
// How far the edge of the sun lies from its middle, so shadows are soft.
const SUN_SIZE = 0.01
const CONTACT = 0.55
// Slanting beams across the road: where each lies, and half its width.
const BEAMS = [
	[-7.4, 0.5],
	[-9.3, 0.9],
	[-16.6, 1],
	[-18.7, 0.32],
	[-33, 0.45],
	[-33.9, 0.18],
	[-36.3, 0.75],
	[-38.1, 0.3],
	[-42.4, 1],
	[-44.3, 0.3],
	[-49.5, 0.9]
] as const
// A whole turn.
const AROUND = 6.2831853
const GOLDEN = 2.39996
const NONE = {back: 0, near: 0, sky: 0, warm: 0}

export type Scene = {
	readonly eyes: Float32Array
	readonly lamps: Float32Array
	readonly path: Float32Array
	readonly tree: Tree
}

// Rolls on through 24 bits, so the shadows are grained the same each time.
class Grain {
	private memory: number

	constructor(seed: number) {
		this.memory = seed
	}

	roll() {
		this.memory = Math.imul(this.memory, 1_664_525) + 1_013_904_223
		// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
		const first = Math.imul(this.memory ^ (this.memory >>> 15), 0x2c_1b_3c_6d)
		// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
		return ((first ^ (first >>> 12)) >>> 8) / 16_777_216
	}
}

function speck(x: number, y: number) {
	const first = Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263)
	// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
	const second = Math.imul(first ^ (first >>> 13), 1_274_126_177)
	// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
	return ((second ^ (second >>> 16)) & 0xff_ff_ff) / 16_777_216
}

function noise(x: number, y: number) {
	const left = Math.floor(x)
	const top = Math.floor(y)
	const across = soft(x - left)
	return lerp(
		lerp(speck(left, top), speck(Number.increment(left), top), across),
		lerp(speck(left, Number.increment(top)), speck(Number.increment(left), Number.increment(top)), across),
		soft(y - top)
	)
}

// How much sun the unseen town lets through to a place.
function gapsAt(at: Vec3, normal: Vec3) {
	if (dot(normal, SUN) <= 0) return 0
	const back = at[1] / SUN[1]
	const x = at[0] - SUN[0] * back
	const z = at[2] - SUN[2] * back
	const ragged = 0.34 * (noise(x * 0.5 + 3, z * 0.5) - 0.5) + 0.16 * (noise(x * 2.3, z * 2.3) - 0.5)
	const far = soft(at[2] + ragged * 4, -60, -66)
	const high = soft(at[1] + ragged, 7.6, 8.4) * soft(at[2], -26, -31)
	const slant = z + x * 0.38 + ragged
	return Array.reduce(BEAMS, Number.max(far, high), (most, one) =>
		Number.max(most, soft(Math.abs(slant - one[0]), one[1] + 0.1, one[1] - 0.1))
	)
}

function acrossOf(normal: Vec3) {
	const across = unit(cross(normal, Math.abs(normal[1]) < 0.9 ? UP : RIGHT))
	return Tuple.make(across, cross(normal, across))
}

// Ways out of a surface, more of them straight up: sideways, over and out.
function fanOf(seed: number, count: number) {
	const grain = new Grain(Math.imul(seed, 2_654_435_761) + 12_345)
	const first = grain.roll()
	const turn = grain.roll()
	return Float64Array.from({length: count * 3}, (_, index) => {
		const ray = Math.floor(index / 3)
		const share = (ray + first) / count
		const angle = AROUND * (ray * 0.61803398875 + turn)
		if (index % 3 === 2) return Math.sqrt(1 - share)
		return Math.sqrt(share) * (index % 3 === 0 ? Math.cos(angle) : Math.sin(angle))
	})
}

// A corner of a triangle and the way to both others.
type Face = readonly [Vec3, Vec3, Vec3]

// Somewhere on it, never quite on its edge.
function placeOn(face: Face, grain: Grain) {
	const [at, one, other] = face
	const x = grain.roll()
	const y = grain.roll()
	const isOver = x + y > 1
	return add(add(at, one, (isOver ? 1 - x : x) * 0.96 + 0.013), other, (isOver ? 1 - y : y) * 0.96 + 0.013)
}

export class Light {
	private readonly scene: Scene
	private readonly tracer: Tracer
	private readonly evenFan = fanOf(77, 128)
	// Two looks from every place a player can stand.
	private readonly looks: readonly number[]

	constructor(scene: Scene) {
		this.scene = scene
		this.tracer = new Tracer(scene.tree)
		this.looks = Array.makeBy((scene.eyes.length / 3) * 2, Function.identity)
	}

	// How much warmth something shining throws back along a ray.
	private glow(wear: number) {
		if (wear === WEAR.river) return 1.9 * Math.exp(-this.tracer.far * 0.17)
		if (wear === WEAR.glow) return 1e-6
		return wear === WEAR.clinker || wear === WEAR.shutters ? 1 : 0
	}

	private lampsAt(at: Vec3, normal: Vec3) {
		const sum = {warm: 0}
		forRange(0, this.scene.lamps.length / 4, index => {
			const way: Vec3 = [
				(this.scene.lamps[index * 4] ?? 0) - at[0],
				(this.scene.lamps[Number.increment(index * 4)] ?? 0) - at[1],
				(this.scene.lamps[index * 4 + 2] ?? 0) - at[2]
			]
			const square = dot(way, way)
			const size = Number.min(this.scene.lamps[index * 4 + 3] ?? 0, 3)
			const might = 0.3 * Math.sqrt(size) + 0.35 * size
			const strength = might * Number.max(0, 1 / (0.35 + square) - 1 / (40 + 60 * might))
			// One right at the place lights no side of it.
			if (strength < 0.0015 || square === 0) return
			const long = Math.sqrt(square)
			const facing = clamp((dot(normal, way) / long) * 0.9 + 0.1)
			if (facing <= 0) return
			const round = 0.25 + 0.25 * Math.sqrt(might)
			const isHidden =
				long > round + 0.1 &&
				this.tracer.ray(add(at, normal, 0.02), scaled(way, 1 / long), long - round, {isAny: true, isSun: true}) >= 0
			sum.warm += strength * facing * (isHidden ? 0.07 : 1) * 1.5
		})
		return sum.warm
	}

	// All light but the sun's. `back` is how much of what it sees is the inside of something.
	private gather(at: Vec3, normal: Vec3, fan: Float64Array) {
		const [across, over] = acrossOf(normal)
		const from = add(at, normal, 0.012)
		const sum = {...NONE}
		const count = fan.length / 3
		forRange(0, count, ray => {
			const u = fan[ray * 3] ?? 0
			const v = fan[Number.increment(ray * 3)] ?? 0
			const w = fan[ray * 3 + 2] ?? 0
			const x = across[0] * u + over[0] * v + normal[0] * w
			const y = across[1] * u + over[1] * v + normal[1] * w
			const z = across[2] * u + over[2] * v + normal[2] * w
			const hit = this.tracer.ray(from, [x, y, z], 70)
			if (hit < 0 || this.tracer.far > 60) {
				const facing = clamp(-z * 0.62 + x * 0.28 + 0.3)
				sum.sky += lerp(0.1245, 0.64, soft(Number.max(0, y), -0.02, 0.7) * facing) * (0.35 + 0.95 * facing)
				return
			}
			if (this.tracer.far < CONTACT) sum.near += 1 - this.tracer.far / CONTACT
			const wear = this.scene.tree.wears[hit] ?? 0
			const glow = this.glow(wear)
			if (glow > 0) {
				sum.warm += glow
				return
			}
			sum.sky += wear === WEAR.rock ? 0.0118 : 0.0119
			if (dot(vectorAt(this.scene.tree.normals, hit * 3), [x, y, z]) > 0) {
				sum.back += 1
			}
		})
		return Tuple.make(sum.sky / count, sum.warm / count + this.lampsAt(at, normal), sum.near / count, sum.back / count)
	}

	private sunAt(at: Vec3, normal: Vec3, rays: number, seed: number) {
		const gaps = gapsAt(at, normal)
		if (gaps <= 0) return 0
		const grain = new Grain(Math.imul(seed, 7919) + 17)
		const across = unit(cross(SUN, UP))
		const over = cross(SUN, across)
		const from = add(at, normal, 0.015)
		return (
			(Array.countBy(Array.range(1, rays), () => {
				const turn = grain.roll() * 6.28
				const reach = Math.sqrt(grain.roll()) * SUN_SIZE
				const way = unit(add(add(SUN, across, Math.cos(turn) * reach), over, Math.sin(turn) * reach))
				return this.tracer.ray(from, way, 55, {isAny: true, isSun: true}) < 0
			}) /
				rays) *
			gaps
		)
	}

	// Light at a place that looks one way: sun, sky, warmth, what is near, and what it sees of the inside of things.
	spot(asked: Float32Array, index: number) {
		const [x = 0, y = 0, z = 0, u = 0, v = 0, w = 0] = asked.subarray(index * 6)
		const at: Vec3 = [x, y, z]
		const normal: Vec3 = [u, v, w]
		return [
			this.sunAt(at, normal, 24, Number.increment(index)),
			...this.gather(at, normal, fanOf(Number.increment(index), 64))
		]
	}

	// The same for a point of a net so many metres wide. Every point throws the same rays, so neighbours agree.
	net(asked: Float32Array, index: number) {
		const [x = 0, y = 0, z = 0, u = 0, v = 0, w = 0, wide = 0] = asked.subarray(index * 7)
		const at: Vec3 = [x, y, z]
		const normal: Vec3 = [u, v, w]
		const [across, over] = acrossOf(normal)
		return [
			dot(normal, SUN) <= 0
				? 0
				: Number.sumAll(
						Array.makeBy(16, part => {
							const beside = add(at, across, (((part % 4) + 0.5) / 4 - 0.5) * wide)
							const spot = add(beside, over, ((Math.floor(part / 4) + 0.5) / 4 - 0.5) * wide)
							return this.sunAt(spot, normal, 1, part * 31 + 5) / 16
						})
					),
			...this.gather(at, normal, this.evenFan)
		]
	}

	// Whether the way from a place is open for so many metres.
	free(asked: Float32Array, index: number) {
		const [x = 0, y = 0, z = 0, u = 0, v = 0, w = 0, far = 0] = asked.subarray(index * 7)
		const way: Vec3 = [u, v, w]
		return [this.tracer.ray(add([x, y, z], way, 0.012), way, far, {isAny: true}) < 0 ? 1 : 0]
	}

	// How many metres of free air are around a place.
	gap(asked: Float32Array, index: number) {
		const [x = 0, y = 0, z = 0] = asked.subarray(index * 3)
		return [
			Array.reduce(Array.range(0, 59), 9, (far, ray) => {
				const up = 1 - (2 * (ray + 0.5)) / 60
				const out = Math.sqrt(1 - up * up)
				const way: Vec3 = [out * Math.cos(ray * GOLDEN), up, out * Math.sin(ray * GOLDEN)]
				return this.tracer.ray([x, y, z], way, far) < 0 ? far : this.tracer.far
			})
		]
	}

	private away(places: readonly Vec3[]) {
		const best = {square: 9e9}
		forRange(0, this.scene.path.length / 3, index => {
			for (const at of places) {
				const x = at[0] - (this.scene.path[index * 3] ?? 0)
				const y = at[1] - (this.scene.path[Number.increment(index * 3)] ?? 0)
				const z = at[2] - (this.scene.path[index * 3 + 2] ?? 0)
				const off = y - clamp(y, -3, 8)
				best.square = Number.min(best.square, x * x + off * off + z * z)
			}
		})
		return Math.sqrt(best.square)
	}

	// Whether open air lies before a triangle, on either side: within reach of the road that is enough.
	private isOpen(own: Face, normal: Vec3, grain: Grain) {
		const [across, over] = acrossOf(normal)
		return Array.some(Array.range(0, 95), ray => {
			const at = placeOn(own, grain)
			const share = ((ray % 24) + 0.5) / 24
			const reach = Math.sqrt(share)
			const outward = scaled(normal, ray % 2 === 1 ? -1 : 1)
			const flat = add(scaled(across, reach * Math.cos(ray * GOLDEN)), scaled(over, reach * Math.sin(ray * GOLDEN)))
			const way = add(flat, outward, Math.sqrt(1 - share))
			const hit = this.tracer.ray(add(at, outward, 0.004), way, 40)
			if (hit < 0) return true
			const met = vectorAt(this.scene.tree.normals, hit * 3)
			return this.tracer.far > 0.9 && dot(met, way) < 0
		})
	}

	// Whether a player could ever see a triangle: they turn all round, jump, and run to every edge.
	seen(asked: Float32Array, triangle: number) {
		if (this.scene.tree.wears[triangle] === WEAR.river) return [1]
		const from = vectorAt(asked, triangle * 9)
		const second = vectorAt(asked, triangle * 9 + 3)
		const third = vectorAt(asked, triangle * 9 + 6)
		const own: Face = [from, add(second, from, -1), add(third, from, -1)]
		const normal = vectorAt(this.scene.tree.normals, triangle * 3)
		const grain = new Grain(Math.imul(triangle, 7919) + 3)
		const middle = scaled(add(add(from, second), third), 1 / 3)
		if (this.away([from, second, third, middle]) < 16 && this.isOpen(own, normal, grain)) return [1]
		return [
			Array.some(this.looks, look => {
				const place = placeOn(own, grain)
				const eye = (Math.floor(look / 2) * 37 + triangle) % (this.scene.eyes.length / 3)
				const spot = vectorAt(this.scene.eyes, eye * 3)
				const way = add(place, spot, -1)
				const long = Math.sqrt(dot(way, way))
				if (Math.abs(dot(normal, way)) < 0.004 * long) return false
				const hit = this.tracer.ray(spot, scaled(way, 1 / long), long * 0.9995 - 0.02, {isAny: true})
				return hit < 0 || hit === triangle
			})
				? 1
				: 0
		]
	}
}

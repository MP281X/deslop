// Four-metre cells. Round at the survey, not in the renderer: different JS engines share this map.
import {Array, Number, Order} from 'effect'

import {clamp, forRange, lerp, soft} from '#rules/math.ts'

export const N = 257
export const AREA = N * N
export const neighbours = [-1, 1, -N, N, Number.increment(N), 1 - N, Number.decrement(N), Number.decrement(-N)]

export function mm(x: number) {
	return Math.floor(x * 1000 + 0.5) / 1000
}
export function east(i: number) {
	return ((i % N) - 128) * 4
}
export function south(i: number) {
	return (Math.floor(i / N) - 128) * 4
}
export function cell(x: number, z: number) {
	return clamp(128 + Math.floor(x / 4 + 0.5), 0, 256) + N * clamp(128 + Math.floor(z / 4 + 0.5), 0, 256)
}

export function random(seed: number) {
	const die = new Uint32Array([seed])
	return function draw() {
		const next = Math.imul(die[0] ?? 0, 1_664_525) + 1_013_904_223
		die[0] = next
		return die[0] / 4_294_967_296
	}
}

export function field(seed: number) {
	function hash(x: number, z: number) {
		// oxlint-disable-next-line eslint/no-bitwise -- Mix two grid coordinates into a 32-bit lattice value.
		const key = Math.imul(x, 17_053) ^ Math.imul(z, 714_781) ^ Math.imul(seed, 52_433)
		// oxlint-disable-next-line eslint/no-bitwise -- Avalanche high bits before the second multiply.
		const mixed = Math.imul(key ^ (key >>> 13), 16_251_749)
		// oxlint-disable-next-line eslint/no-bitwise -- Map the unsigned word to one unit of height.
		return ((mixed ^ (mixed >>> 16)) >>> 0) / 4_294_967_296
	}
	return function noise(x: number, z: number, size: number) {
		const u = x / size
		const v = z / size
		const i = Math.floor(u)
		const j = Math.floor(v)
		const a = soft(u - i)
		const b = soft(v - j)
		return lerp(
			lerp(hash(i, j), hash(Number.increment(i), j), a),
			lerp(hash(i, Number.increment(j)), hash(Number.increment(i), Number.increment(j)), a),
			b
		)
	}
}

export function relief(seed: number) {
	const draw = random(seed)
	const phase = draw() * 50
	const type = ((seed % 3) + 3) % 3
	const noise = field(seed)
	const islands = Array.makeBy(16, i => {
		const angle = i * 2.399 + phase
		const radius = 120 + Math.sqrt(draw()) * 350
		return {r: 75 + draw() * 74, x: radius * Math.cos(angle), z: radius * Math.sin(angle)}
	})
	const land = {H: new Float32Array(AREA), phase, type}
	forRange(0, AREA, i => {
		const x = east(i)
		const z = south(i)
		const u = x + 110 * (noise(x, z, 153) - 0.5)
		const v = z + 92 * (noise(x - 225, z, 131) - 0.5)
		const r = Math.hypot(u, v)
		const j = noise(u, v, 66)
		const n = noise(u, v, 144)
		const detail = (j - 0.5) * 24 + (noise(x, z, 27) - 0.5) * 9 + (noise(x, z, 10) - 0.5) * 3
		const ridge = 1 - Math.abs(Number.decrement(noise(u + 195, v, 91) * 2))
		if (type === 0) {
			const gorge = r * Math.abs(Math.sin((Math.atan2(v, u) + phase * 0.29) * 1.5))
			land.H[i] = mm(
				-14 +
					soft(gorge, 6, 72) * (33 + 26 * n) +
					soft(gorge, 63, 150) * (23 + 64 * ridge ** 3) +
					detail -
					0.044 * v +
					soft(r, 418, 522) * 82
			)
		} else if (type === 1) {
			const y =
				-17 +
				soft(r, 125, 217) * (19 + 32 * n + 23 * j) +
				soft(r, 315, 462) * (25 + 92 * n * ridge) +
				detail +
				57 * soft(76 - r, 0, 60)
			land.H[i] = mm(y * 0.72 + Math.floor(y / 6 + 0.5) * 6 * 0.28)
		} else {
			const bank = Array.reduce(islands, -80, (top, p) =>
				Number.max(top, (1 - Math.hypot(u - p.x, v - p.z) / p.r) * 42)
			)
			land.H[i] = mm(
				Number.max(bank, Number.max(41 - r * 0.42, -(u + v * 0.49 + 218) * 0.33 + 20 * n)) +
					detail -
					8 +
					soft(bank, 10, 39) * ridge * 39
			)
		}
	})
	const wet = new Float32Array(AREA)
	const flow = new Int32Array(AREA)
	forRange(0, AREA, i => {
		wet[i] = 1
		flow[i] = -1
	})
	const water = new Float32Array(AREA)
	function lowest(i: number) {
		const low = {index: i}
		for (const d of neighbours) if ((land.H[i + d] ?? Infinity) < (land.H[low.index] ?? Infinity)) low.index = i + d
		return low.index
	}
	function edge(i: number) {
		return i < N || i >= AREA - N || i % N === 0 || i % N === 256
	}
	// Six passes of talus creep, then accumulate runoff from the divide down.
	forRange(0, 6, () => {
		forRange(N, AREA - N, i => {
			if (edge(i)) return
			const t = lowest(i)
			const from = land.H[i] ?? 0
			const to = land.H[t] ?? 0
			const slip = Number.max(0, from - to - 3) * 0.14
			land.H[i] = from - slip
			land.H[t] = to + slip * 0.77
		})
	})
	const order = Array.sortWith(Array.range(0, Number.decrement(AREA)), i => -(land.H[i] ?? 0), Order.Number)
	for (const i of order) {
		if ((land.H[i] ?? 0) > 0 && !edge(i)) {
			const t = lowest(i)
			if (i !== t) {
				flow[i] = t
				wet[t] = (wet[t] ?? 0) + (wet[i] ?? 0)
			}
		}
		const cut = Number.min(2.6, 0.105 * Math.sqrt(wet[i] ?? 0))
		water[i] = (land.H[i] ?? 0) - cut * 0.72
		land.H[i] = (land.H[i] ?? 0) - cut
	}
	return {H: land.H, N, flow, phase: land.phase, seed, type: land.type, water, wet}
}
export type Relief = ReturnType<typeof relief>

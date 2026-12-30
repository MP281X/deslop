// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Number, Predicate} from 'effect'

import {ease, larger, lerp, smaller, smooth} from './math.ts'

export const WORLD_SEED = 1655
export const PITCH = 0.8
export const FIELD = 40
export function basin(x: number, z: number) {
	return larger(Math.abs(x), Math.abs(z)) <= 20
}

export function scatter(x: number, z: number, seed: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Avalanche the two signed cell coordinates before scaling to [0,1).
	const a = Math.imul(x, 0x1f_12_3b_b5) ^ Math.imul(z, 0x5f_35_64_95) ^ Math.imul(seed, 0x6d_2b_79_f5)
	// oxlint-disable-next-line eslint/no-bitwise -- Integer avalanche.
	const b = Math.imul(a ^ (a >>> 16), 0x7f_eb_35_2d)
	// oxlint-disable-next-line eslint/no-bitwise -- Integer avalanche.
	const c = Math.imul(b ^ (b >>> 15), 0x84_6c_a6_8b)
	// oxlint-disable-next-line eslint/no-bitwise -- Interpret the result as unsigned.
	return ((c ^ (c >>> 16)) >>> 0) / 4_294_967_296
}

function noise(x: number, z: number, scale: number, key: number) {
	const u = x / scale
	const v = z / scale
	const i = Math.floor(u)
	const j = Math.floor(v)
	const a = ease(u - i)
	const b = ease(v - j)
	const right = Number.increment(i)
	const next = Number.increment(j)
	return Number.decrement(
		lerp(
			lerp(scatter(i, j, key), scatter(right, j, key), a),
			lerp(scatter(i, next, key), scatter(right, next, key), a),
			b
		) * 2
	)
}

export type Shore = (x: number, z: number) => number

// Broad coastal shelves, crumpled above the tree line. A second field measures
// distance to valley axes. Their floodplain is cut *into* the relief, not
// painted on it. The long profile loses height in steps at outcrops.
function sample(i: number, j: number, seed: number, shore: Shore) {
	const x = i * PITCH
	const z = j * PITCH
	const rim = larger(Math.abs(x), Math.abs(z))
	if (rim <= 20) return {bed: shore(x, z), grove: 0, i, j, snow: 0, water: 0}
	const u = x + noise(x, z, 107, seed) * 24 + noise(x, z, 35, seed + 7) * 4
	const v = z + noise(z, x, 94, seed + 2) * 19
	const a = u * 0.8 - v * 0.6
	const b = v * 0.8 + u * 0.6
	const continent = noise(a, b, 313, seed + 3) * 47 + noise(u, v, 137, seed + 4) * 13 + 23
	const fold = smooth(continent, 17, 63)
	const ridge = 1 - Math.abs(noise(u, v, 104, seed + 5))
	const knoll = noise(a, b, 53, seed + 6)
	const grit = noise(x, z, 14, seed + 8)
	const grove = noise(a, b, 69, seed + 12) * 0.76 + knoll * 0.32 + grit * 0.17
	// Natural winding meanders and organic pool widenings (never ruler-straight channels).
	const meander = noise(a, b, 89, seed + 10) + noise(u, v, 37, seed + 11) * 0.24 + noise(x, z, 17, seed + 15) * 0.065
	const valley = Math.abs(meander) * 62
	const poolWiden = smooth(noise(u, v, 43, seed + 16), 0.1, 0.75) * 3.4
	const width = 2.6 + smooth(grove, -0.4, 0.8) * 2.8 + Number.increment(noise(u, v, 24, seed + 13)) * 1.15 + poolWiden
	const shelf = larger(0, continent * 0.48 - 3.5)
	const lip = shelf % 3.4
	// Crisp rock-shelf cascades rather than wide striped ramps.
	const stream = shelf - lip * 0.92 + 3.128 * smooth(lip, 2.55, 2.82)
	const depth = 0.38 + smooth(grove, -0.12, 0.66) * 0.95 + poolWiden * 0.14
	const gravel = stream - depth + smooth(valley, width * 0.22, width * 1.58) * (depth + 0.82) + 0.14 * grit
	const rock = fold * (ridge * ridge * 46 + knoll * 11 + grit * 1.7)
	const relief = continent * 0.67 + rock + knoll * 5 + grit * 0.92 + noise(u, v, 6, seed + 14) * 0.21
	const shoreward = smooth(continent, -4, 8)
	const low = lerp(relief, gravel, shoreward)
	const wall = smooth(valley, Number.increment(width), width + 27 + knoll * 7)
	const height = lerp(low, relief, wall)
	const join = smooth(rim, 24, 78)
	const meadow = 1.1 + 0.055 * (rim - 20) + knoll * 0.7 + grit * 0.28
	const bank = rim >= 28 ? meadow : lerp(shore(x, z), meadow, smooth(rim, 20, 28))
	const bed = lerp(bank, height, join)
	const water = stream * (1 - wall) * join
	return {bed, grove, i, j, snow: smooth(bed + grove * 6 + grit * 2, 53, 67), water}
}

export class Watershed {
	readonly seed: number
	private readonly shore: Shore
	private readonly samples: ReturnType<typeof sample>[] = []
	constructor(seed: number, shore: Shore) {
		this.seed = seed
		this.shore = shore
	}
	// No location is a cache key by itself. A collision, eviction or a teleport
	// can only cost another evaluation, never return somebody else's terrain.
	node(i: number, j: number) {
		const key = (Math.imul(i, 31_337) + Math.imul(j, 1319) + 2 ** 32) % 65_536
		const known = this.samples[key]
		if (Predicate.isNotUndefined(known) && known.i === i && known.j === j) return known
		const fresh = sample(i, j, this.seed, this.shore)
		this.samples[key] = fresh
		return fresh
	}
	read(x: number, z: number, field: keyof ReturnType<typeof sample>) {
		const u = x / PITCH
		const v = z / PITCH
		const i = Math.floor(u)
		const j = Math.floor(v)
		const a = u - i
		const b = v - j
		const r = Number.increment(i)
		const t = Number.increment(j)
		return (
			this.node(i, j)[field] * (1 - larger(a, b)) +
			this.node(r, t)[field] * smaller(a, b) +
			this.node(a > b ? r : i, a > b ? j : t)[field] * Math.abs(a - b)
		)
	}
}

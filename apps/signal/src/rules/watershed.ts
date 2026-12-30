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

// Resistant seams split even a flooded valley into separate chutes.
// Their toes project farther into the plunge pool than their crowns.
// This is bed geometry, shared by feet, water and the shadow pass.
function outcrop(
	gravel: number,
	reach: {
		readonly a: number
		readonly axis: number
		readonly b: number
		readonly base: number
		readonly fault: number
		readonly seed: number
		readonly valley: number
		readonly width: number
		readonly x: number
		readonly z: number
	}
) {
	if (Math.abs(reach.fault) >= 0.88 || reach.valley >= reach.width + 15) return gravel
	const seam = noise(reach.x, reach.z, 4.8, reach.seed + 18)
	const joint = noise(reach.x, reach.z, 1.9, reach.seed + 19)
	const strength = seam + 0.52 * joint + smooth(reach.valley, reach.width * 0.52, reach.width * 1.16) * 0.6
	const toe = smooth(reach.fault, -0.81 + joint * 0.07, -0.23 + joint * 0.15) * (1 - smooth(reach.fault, 0.17, 0.88))
	// In a narrow channel keep at least one lattice interval in the
	// thalweg. In broad pools let stone divide the full width.
	const change =
		62 *
		larger(
			Math.abs(noise(Number.increment(reach.a), reach.b, 89, reach.seed + 10) - reach.axis),
			Math.abs(noise(reach.a, Number.increment(reach.b), 89, reach.seed + 10) - reach.axis)
		)
	const core = larger(reach.width * 0.073, change * 1.08)
	const channel = smooth(reach.valley, core, core + reach.width * 0.16)
	const rib =
		smooth(strength, -0.41, 0.06) * channel * toe * (1 - smooth(reach.valley, reach.width + 5, reach.width + 15))
	const cap = reach.base + 5.18 + seam * 2.45 + joint * 1.19
	// Lower blocks wedged against the foot split a broad curtain even
	// where softer stone above has been cut back to the upper pool.
	const spur =
		channel * smooth(-joint, 0.34, 0.57) * smooth(reach.fault, -0.61, -0.27) * (1 - smooth(reach.fault, -0.09, 0.18))
	const ledge = lerp(gravel, larger(gravel, reach.base + 2.67 - joint * 0.44), spur)
	return lerp(ledge, larger(ledge, cap), rib)
}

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
	const axis = noise(a, b, 89, seed + 10)
	const valley = Math.abs(axis + noise(u, v, 31, seed + 11) * 0.086) * 62
	// Irregular organic shoreline width & rocky eddies (breaks up smooth constant-width ruler canals!).
	const bankVar = noise(x, z, 11, seed + 15) * 0.92 + noise(x, z, 5, seed + 16) * 0.38
	const width = larger(2, 3.1 + grove * 1.6 + noise(u, v, 24, seed + 13) * 0.92 + bankVar)
	const shelf = larger(0, continent * 0.48 - 3.5)
	const lip = shelf % 4.5
	// Fractures push the brink back into the shelf. Keep the two pools
	// level: only the short reach between them follows those fractures.
	const fault = lip - 2.69 + grit * 0.21 + bankVar * 0.11 + noise(x, z, 3.8, seed + 20) * 0.13
	const brink = smooth(fault, -0.12, 0.14)
	const crest = brink * (1 - smooth(fault, 0.15, 0.46)) * noise(x, z, 2.1, seed + 21)
	const stream = shelf - lip * 0.92 + 4.14 * brink + 0.37 * crest
	const depth = 0.36 + smooth(grove, -0.12, 0.66) * 0.97
	const shoal = 0.24 * grit + 0.15 * noise(x, z, 5.5, seed + 17)
	const shoreDepth = depth - smooth(valley, width * 0.24, width * 1.56) * (depth + 0.82) - shoal
	// Scour the shallows around groups of harder stones. Keep the bed
	// continuous under the water and above it, including at a fall.
	const margin = 1 - smooth(Math.abs(shoreDepth), 0.02, 0.32)
	const gravel = margin > 0 ? noise(x, z, 1.67, seed + 22) : 0
	const floor = stream - shoreDepth + margin * (0.21 * gravel + 0.14 * smooth(gravel, 0.36, 0.72))
	const rock = fold * (ridge * ridge * 46 + knoll * 11 + grit * 1.7)
	const relief = continent * 0.67 + rock + knoll * 5 + grit * 0.92 + noise(u, v, 6, seed + 14) * 0.21
	const shoreward = smooth(continent, -4, 8)
	const low = lerp(relief, outcrop(floor, {a, axis, b, base: shelf - lip, fault, seed, valley, width, x, z}), shoreward)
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

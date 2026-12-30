// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Array, Number, Option, Predicate} from 'effect'

import {exactHypot} from './exact.ts'
import {ease, larger, lerp, smaller, smooth} from './math.ts'
import {Vec} from './vector.ts'

export const WORLD_SEED = 1655
export const PITCH = 0.8
export const FIELD = 40
const REACH = 3 * FIELD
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

// Keep the coarse drainage survey separate from the rock detail. A fall
// needs a real channel, high ground on both banks and a downhill run.
function survey(x: number, z: number, seed: number) {
	const u = x + noise(x, z, 107, seed) * 24 + noise(x, z, 35, seed + 7) * 4
	const v = z + noise(z, x, 94, seed + 2) * 19
	const a = u * 0.8 - v * 0.6
	const b = v * 0.8 + u * 0.6
	const continent = noise(a, b, 313, seed + 3) * 47 + noise(u, v, 137, seed + 4) * 13 + 23
	return {a, axis: (noise(a, b, 89, seed + 10) + noise(u, v, 31, seed + 11) * 0.086) * 62, b, continent, u, v}
}

function gorge(i: number, j: number, seed: number) {
	return {
		i,
		j,
		site: Option.getOrUndefined(
			Array.findFirst(Array.range(0, 24), k => {
				const u = i * REACH + 50 + (k % 5) * 5
				const v = j * REACH + 50 + Math.floor(k / 5) * 5
				if (larger(Math.abs(u), Math.abs(v)) < 110) return Option.none()
				const p = survey(u, v, seed)
				if (p.continent < 25 || Math.abs(p.axis) > 6) return Option.none()
				const gx = (survey(u + 2, v, seed).axis - survey(u - 2, v, seed).axis) * 0.25
				const gz = (survey(u, v + 2, seed).axis - survey(u, v - 2, seed).axis) * 0.25
				const grade = exactHypot(gx, gz)
				if (grade < 0.66 || Math.abs(p.axis) > grade * 2.7) return Option.none()
				const x = u - (gx * p.axis) / (grade * grade)
				const z = v - (gz * p.axis) / (grade * grade)
				const a = gz / grade
				const b = -gx / grade
				const head = survey(x + 17 * a, z + 17 * b, seed)
				const foot = survey(x - 17 * a, z - 17 * b, seed)
				const rise = head.continent - foot.continent
				if (Math.abs(rise) < 6 || larger(Math.abs(head.axis), Math.abs(foot.axis)) > 9) return Option.none()
				const dx = a * Math.sign(rise)
				const dz = b * Math.sign(rise)
				// Leave six metres on either side of the upstream crossing,
				// plus the same clear margin as a dry landing.
				if (
					Math.abs(x + 4 * dx - i * REACH - 60) + 6 * Math.abs(dz) > 17.55 ||
					Math.abs(z + 4 * dz - j * REACH - 60) + 6 * Math.abs(dx) > 17.55
				) {
					return Option.none()
				}
				// The falls spend only the head available between the two
				// pool ends. Reject a bend that drains back towards the lip.
				const source = survey(x + dx * 23, z + dz * 23, seed)
				const mouth = survey(x - dx * 23, z - dz * 23, seed)
				if (
					source.continent < larger(head.continent, foot.continent) + 0.5 ||
					mouth.continent > smaller(head.continent, foot.continent) - 0.5
				) {
					return Option.none()
				}
				return Option.some({
					drop: smaller(8, Math.abs(rise) * 0.39),
					dx,
					dz,
					level: (head.continent + foot.continent) * 0.195 - 3.5,
					x,
					z
				})
			})
		)
	}
}

// All changes are zero before the survey cell boundary. Collapse the
// gradient of this short reach into a single lip; pinch the channel there
// and erode a wider bowl at its foot. No height contours outside the gorge.
function sample(i: number, j: number, seed: number, shore: Shore, site: ReturnType<typeof gorge>['site']) {
	const x = i * PITCH
	const z = j * PITCH
	const rim = larger(Math.abs(x), Math.abs(z))
	if (rim <= 20) return {bed: shore(x, z), fall: 0, grove: 0, i, j, snow: 0, water: 0}
	const p = survey(x, z, seed)
	const fold = smooth(p.continent, 17, 63)
	const ridge = 1 - Math.abs(noise(p.u, p.v, 104, seed + 5))
	const knoll = noise(p.a, p.b, 53, seed + 6)
	const grit = noise(x, z, 14, seed + 8)
	const grove = noise(p.a, p.b, 69, seed + 12) * 0.76 + knoll * 0.32 + grit * 0.17
	const bankVar = noise(x, z, 11, seed + 15) * 0.92 + noise(x, z, 5, seed + 16) * 0.38
	const breadth = larger(2, 3.1 + grove * 1.6 + noise(p.u, p.v, 24, seed + 13) * 0.92 + bankVar)
	const shelf = larger(0, p.continent * 0.39 - 3.5)
	const along = Predicate.isNotUndefined(site) ? (x - site.x) * site.dx + (z - site.z) * site.dz : 0
	const side = Predicate.isNotUndefined(site) ? (z - site.z) * site.dx - (x - site.x) * site.dz : 0
	const reach = Predicate.isNotUndefined(site) ? 1 - smooth(exactHypot(along, side), 9, 23) : 0
	const joint = reach > 0 ? noise(x, z, 2.4, seed + 21) : 0
	const lip = along + 0.36 * joint + 0.21 * bankVar
	const fall = reach * (1 - smooth(Math.abs(lip), 1.2, 3.8)) * (1 - smooth(Math.abs(side), 3, 5))
	const plunge = reach * (1 - smooth(Math.abs(along + 4), 1, 5))
	const pools = (1 - smooth(Math.abs(along), 17, 23)) * (1 - smooth(Math.abs(side), 6, 16))
	const stream = Predicate.isNotUndefined(site)
		? lerp(shelf, site.level + site.drop * (smooth(lip, -0.39, 0.41) - 0.5), pools)
		: shelf
	const valley = lerp(Math.abs(p.axis), Math.abs(side + 0.43 * bankVar), reach)
	const width = lerp(breadth, 2.65 + 0.37 * joint + 1.54 * plunge - 0.69 * fall, reach)
	const depth = 0.36 + smooth(grove, -0.12, 0.66) * 0.97 + 0.41 * reach + 0.72 * plunge
	const shoal = 0.24 * grit + 0.15 * noise(x, z, 5.5, seed + 17)
	const shoreDepth = depth - smooth(valley, width * 0.24, width * 1.56) * (depth + 0.82) - shoal
	const margin = 1 - smooth(Math.abs(shoreDepth), 0.02, 0.32)
	const gravel = margin > 0 ? noise(x, z, 1.67, seed + 22) : 0
	const spur = reach * smooth(valley, 1.15, 3.5) * smooth(joint, -0.18, 0.71) * (1 - smooth(Math.abs(lip), 0.6, 3.2))
	// Resistant shelves flank both the head of the plunge and narrow
	// alpine gorges. Flat caps give the hook a dry landing above the cut.
	const rimRock = reach * smooth(along, -3, 1)
	const gorgeWall = smooth(fold, 0.5, 0.96) * smooth(ridge * ridge, 0.3, 0.83)
	const ledges = larger(rimRock, gorgeWall * (1 - reach)) * smooth(valley, width * 0.84, width + 1.32)
	const floor =
		stream - shoreDepth + margin * (0.21 * gravel + 0.14 * smooth(gravel, 0.36, 0.72)) + spur * 2.7 + ledges * 2.15

	// Long folded spines split into tributary ribs and then gullies.
	// Keep the small displacements on exposed rock, out of the meadows.
	const spine = ridge * ridge
	const rib = 1 - Math.abs(noise(p.a + knoll * 9, p.b * 0.58, 32, seed + 23))
	const gully = Math.abs(noise(p.u + grit * 2, p.v * 0.72, 12, seed + 24))
	const crag = fold * spine
	const rock = fold * (spine * (53 + rib * rib * 24 - gully * 8) + knoll * 12 + grit * 2.1)
	const ledge = crag > 0.03 ? noise(p.a, p.b * 0.47, 4.8, seed + 25) * smooth(crag, 0.03, 0.55) * 1.12 : 0
	// Resistant beds crop out along the tilted spine. The tilt and
	// fractured ribs keep terraces local to a face, never a global contour.
	const summit = p.continent * 0.67 + rock + knoll * 5 + grit * 0.92 + noise(p.u, p.v, 6, seed + 14) * 0.21 + ledge
	const bedding = (summit + p.a * 0.12 + rib * 7 + knoll * 14) / 9
	const layer = bedding - Math.floor(bedding)
	const relief = summit + smooth(crag, 0.09, 0.64) * (5.4 * (smooth(layer, 0.34, 0.61) - layer) - 6 * gully * gully)
	const shoreward = smooth(p.continent, -4, 8)
	const low = lerp(relief, floor, shoreward)
	const wall = smooth(valley, width + 1.55 + 2.42 * larger(rimRock, gorgeWall), width + 27 + knoll * 7 - 10 * reach)
	const height = lerp(low, lerp(relief, larger(relief, stream + 1.6), reach), wall)
	const join = smooth(rim, 24, 78)
	const meadow = 1.1 + 0.055 * (rim - 20) + knoll * 0.7 + grit * 0.28
	const bank = rim >= 28 ? meadow : lerp(shore(x, z), meadow, smooth(rim, 20, 28))
	const bed = lerp(bank, height, join)
	const water = stream * join
	return {bed, fall, grove, i, j, snow: smooth(bed + grove * 6 + grit * 2, 53, 67), water}
}

export class Watershed {
	readonly seed: number
	private readonly shore: Shore
	private readonly reaches: ReturnType<typeof gorge>[] = []
	private readonly samples: ReturnType<typeof sample>[] = []
	constructor(seed: number, shore: Shore) {
		this.seed = seed
		this.shore = shore
	}
	gorgeAt(x: number, z: number) {
		const a = Math.floor(x / REACH)
		const b = Math.floor(z / REACH)
		const slot = ((Math.imul(a, 37) + b) % 1024) + 1024
		const saved = this.reaches[slot]
		const reach = saved?.i === a && saved.j === b ? saved : gorge(a, b, this.seed)
		this.reaches[slot] = reach
		return reach.site
	}
	// No location is a cache key by itself. A collision, eviction or a teleport
	// can only cost another evaluation, never return somebody else's terrain.
	node(i: number, j: number) {
		const key = (Math.imul(i, 31_337) + Math.imul(j, 1319) + 2 ** 32) % 65_536
		const known = this.samples[key]
		if (Predicate.isNotUndefined(known) && known.i === i && known.j === j) return known
		const fresh = sample(i, j, this.seed, this.shore, this.gorgeAt(i * PITCH, j * PITCH))
		this.samples[key] = fresh
		return fresh
	}
	// Between lattice edges the bed and water are linear. A rope is
	// straight and a flight with a midpoint bend is concave, so checking
	// each crossing (including the diagonal) covers the whole interval.
	clears(from: Vec, to: Vec, lift: number) {
		const point = new Vec()
		return Array.every(
			[
				[from.x, to.x],
				[from.z, to.z],
				[from.x - from.z, to.x - to.z]
			] as const,
			edge => {
				const [a, b] = edge
				const start = Number.increment(Math.floor(smaller(a, b) / PITCH))
				const end = Number.decrement(Math.ceil(larger(a, b) / PITCH))
				if (start > end) return true
				return Array.every(Array.range(start, end), k => {
					const t = (k * PITCH - a) / (b - a)
					point.between(from, to, t)
					return (
						larger(this.read(point.x, point.z, 'bed'), this.read(point.x, point.z, 'water')) <=
						point.y + 2 * t * (1 - t) * lift + 1e-7
					)
				})
			}
		)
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

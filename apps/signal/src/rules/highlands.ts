// Folded ridges over river valleys: meadows and groves below, bare rock and snow above.
import {Array, Option, Predicate} from 'effect'

import type {Biome, Knot, Round} from './biome.ts'
import {exactHypot} from './exact.ts'
import {larger, lerp, smaller, smooth} from './math.ts'
import {noise, PITCH, SURVEY} from './watershed.ts'

const SNOW = [53, 67] as const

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

// All changes are zero before the survey cell boundary. Collapse the
// gradient of this short reach into a single lip; pinch the channel there
// and erode a wider bowl at its foot. No height contours outside the gorge.
function sample(i: number, j: number, seed: number, round: Round) {
	const x = i * PITCH
	const z = j * PITCH
	const rim = larger(Math.abs(x), Math.abs(z))
	if (rim <= 20) return {bed: round.shore(x, z), fall: 0, grove: 0, i, j, snow: 0, water: 0} satisfies Knot
	const site = Option.getOrUndefined(round.falls)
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
	// Cut tributaries before exposing the beds. Soft rock washes out in
	// the gullies and accumulates in a broad ramp at the foot of the wall.
	const channel = 1 - smooth(gully, 0.015, 0.28)
	const relief = summit - channel * (3 + 8 * rib) * smooth(crag, 0.02, 0.48)
	const shoreward = smooth(p.continent, -4, 8)
	const low = lerp(relief, floor, shoreward)
	const wall = smooth(valley, width + 1.55 + 2.42 * larger(rimRock, gorgeWall), width + 27 + knoll * 7 - 10 * reach)
	const flank = lerp(low, lerp(relief, larger(relief, stream + 1.6), reach), wall)
	// Apply the bedding *after* cutting the valley. Otherwise the river
	// interpolation stretches every flat cap back into a single smooth ramp.
	const bedrock = (flank + p.a * 0.044 - p.b * 0.032 + knoll * 2) / 7.6
	const fraction = bedrock - Math.floor(bedrock)
	const step = smooth(fraction, 0.39, 0.61) - fraction
	const apron = smooth(flank - stream, 2.4, 8.5)
	const exposed = larger(smooth(crag, 0.045, 0.36), smooth(relief - low, 9, 36) * (1 - smooth(wall, 0.78, 1)))
	const height = flank + 7.6 * step * apron * exposed * (1 - reach) * (0.97 - 0.31 * channel)
	const join = smooth(rim, 24, 78)
	const meadow = 1.1 + 0.055 * (rim - 20) + knoll * 0.7 + grit * 0.28
	const bank = rim >= 28 ? meadow : lerp(round.shore(x, z), meadow, smooth(rim, 20, 28))
	const bed = lerp(bank, height, join)
	const water = stream * join
	return {bed, fall, grove, i, j, snow: smooth(bed + grove * 6 + grit * 2, ...SNOW), water} satisfies Knot
}

/** The point of a valley's stream beside a place, and the way the stream runs there; none where a fall could not stand. */
function midstream(u: number, v: number, seed: number) {
	const p = survey(u, v, seed)
	if (larger(Math.abs(u), Math.abs(v)) < 110 || p.continent < 25 || Math.abs(p.axis) > 6) return Option.none()
	const gx = (survey(u + 2, v, seed).axis - survey(u - 2, v, seed).axis) * 0.25
	const gz = (survey(u, v + 2, seed).axis - survey(u, v - 2, seed).axis) * 0.25
	const grade = exactHypot(gx, gz)
	if (grade < 0.66 || Math.abs(p.axis) > grade * 2.7) return Option.none()
	return Option.some({
		a: gz / grade,
		b: -gx / grade,
		x: u - (gx * p.axis) / (grade * grade),
		z: v - (gz * p.axis) / (grade * grade)
	})
}

export const HIGHLANDS: Biome = {
	folk: ['first', 'caged', 'half', 'torn'],
	land: {
		falls(i: number, j: number, seed: number) {
			return Array.findFirst(Array.range(0, 24), k =>
				Option.flatMap(midstream(i * SURVEY + 50 + (k % 5) * 5, j * SURVEY + 50 + Math.floor(k / 5) * 5, seed), at => {
					const head = survey(at.x + 17 * at.a, at.z + 17 * at.b, seed)
					const foot = survey(at.x - 17 * at.a, at.z - 17 * at.b, seed)
					const rise = head.continent - foot.continent
					if (Math.abs(rise) < 6 || larger(Math.abs(head.axis), Math.abs(foot.axis)) > 9) return Option.none()
					const dx = at.a * Math.sign(rise)
					const dz = at.b * Math.sign(rise)
					const source = survey(at.x + dx * 23, at.z + dz * 23, seed)
					const mouth = survey(at.x - dx * 23, at.z - dz * 23, seed)
					// Leave six metres on either side of the upstream crossing,
					// plus the same clear margin as a dry landing. The falls spend
					// only the head available between the two pool ends. Reject a
					// bend that drains back towards the lip.
					if (
						larger(
							Math.abs(at.x + 4 * dx - i * SURVEY - 60) + 6 * Math.abs(dz),
							Math.abs(at.z + 4 * dz - j * SURVEY - 60) + 6 * Math.abs(dx)
						) > 17.55
					) {
						return Option.none()
					}
					return Option.liftPredicate(
						{
							drop: smaller(8, Math.abs(rise) * 0.39),
							dx,
							dz,
							level: (head.continent + foot.continent) * 0.195 - 3.5,
							x: at.x,
							z: at.z
						},
						() =>
							source.continent >= larger(head.continent, foot.continent) + 0.5 &&
							mouth.continent <= smaller(head.continent, foot.continent) - 0.5
					)
				})
			)
		},
		sample
	},
	look: {
		colours: {
			algae: [[0.156, 0.29, 0.278]],
			grass: [
				[0.245, 0.353, 0.234],
				[0.739, 0.601, 0.309]
			],
			leaf: [
				[0.103, 0.273, 0.225],
				[0.354, 0.502, 0.284],
				[0.732, 0.677, 0.291]
			],
			moss: [[0.414, 0.475, 0.264]],
			needle: [[0.66, 0.83, 0.94]],
			pool: [
				[0.267, 0.511, 0.467],
				[0.103, 0.269, 0.347]
			],
			sand: [
				[0.456, 0.325, 0.215],
				[0.866, 0.735, 0.477]
			],
			slate: [
				[0.295, 0.356, 0.41],
				[0.65, 0.687, 0.666]
			],
			snow: [[0.96, 0.969, 0.916]],
			tip: [[0.107, 0.079, 0.023]],
			vein: [[0.13, 0.1, 0.07]]
		},
		growth: {bush: 0.74, crown: 0.052, fern: 1, flower: 0.61, meadow: 1, reed: 0.49, spire: 0.009},
		rock: {beds: 0.48, east: 0.24, from: 43, level: 0.85, south: -0.17, white: 62}
	},
	map: {grove: [143, 163, 112], high: [212, 200, 191], meadow: [234, 208, 150], rise: [24, 59]},
	settlements: [
		{above: -Infinity, name: 'tower', upTo: 0.28},
		{above: -Infinity, name: 'aqueduct', upTo: 0.54},
		{above: 29, name: 'hamlet', upTo: 1},
		{above: -Infinity, name: 'town', upTo: 1}
	],
	snow: SNOW,
	sounds: {birds: {below: 36, grove: 0.08}, crest: 28, wind: 47},
	// Broad grounded boulders, never upright pointed ones.
	stones: {
		dry: {
			chance: [0.072, 0.077],
			half: {x: [0.72, 0.96], z: [0.64, 0.74]},
			matched: true,
			name: 'outcrop',
			rise: [0.42, 0.76],
			slope: 0.48,
			snowRise: 0.48
		},
		shore: {
			chance: [0.24, 0],
			half: {x: [0.62, 0.76], z: [0.54, 0.58]},
			matched: false,
			name: 'outcrop',
			rise: [0.3, 0.46],
			slope: 0.4,
			snowRise: 0
		}
	},
	trees: {
		chance: {anywhere: 0.21, grove: 0.78, snow: 0.48},
		high: {height: [6, 7], trees: [{name: 'pine', upTo: 1}]},
		line: [30, 14],
		low: {
			height: [3.3, 4],
			trees: [
				{name: 'oak', upTo: 0.36},
				{name: 'orchard', upTo: 0.68},
				{name: 'birch', upTo: 1}
			]
		}
	},
	wind: [2, 58]
}

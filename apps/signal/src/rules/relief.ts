// The bare land, before anybody built or walked there: the open country of folded ridges and river valleys, and what
// limestone, slate and the great woods make of it where they take over.
import {Array, Option, Predicate} from 'effect'

import type {Falls, Knot, Round} from './biome.ts'
import {combAt} from './blackcomb.ts'
import {climateAt} from './climate.ts'
import {exactHypot} from './exact.ts'
import {larger, lerp, smaller, smooth} from './math.ts'
import type {Flat} from './math.ts'
import {floorAt} from './rootvault.ts'
import {shelfAt, sills, spills, streamAt} from './splitwater.ts'
import {jutAt, noise, PITCH, STRETCH, survey} from './survey.ts'

// The point of a valley's stream beside a place, and the way the stream runs there; none where a fall could not stand.
function midstream(u: number, v: number, seed: number) {
	if (larger(Math.abs(u), Math.abs(v)) < 110 || climateAt(u, v, seed).split > 0) return Option.none()
	const p = survey(u, v, seed)
	if (p.continent < 25 || Math.abs(p.axis) > 6) return Option.none()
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

// Where the river of the open country drops within one such square, if it does.
export function fallsAt(i: number, j: number, seed: number) {
	return Array.findFirst(Array.range(0, 24), k =>
		Option.flatMap(midstream(i * STRETCH + 50 + (k % 5) * 5, j * STRETCH + 50 + Math.floor(k / 5) * 5, seed), at => {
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
					Math.abs(at.x + 4 * dx - i * STRETCH - 60) + 6 * Math.abs(dz),
					Math.abs(at.z + 4 * dz - j * STRETCH - 60) + 6 * Math.abs(dx)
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
					mouth.continent <= smaller(head.continent, foot.continent) - 0.5 &&
					// Limestone near either pool sets its own water level.
					larger(
						climateAt(at.x + dx * 23, at.z + dz * 23, seed).split,
						climateAt(at.x - dx * 23, at.z - dz * 23, seed).split
					) <= 0
			)
		})
	)
}

// Metres down a gorge and across it, how much of it is felt there, and where its lip breaks off.
function ravine(falls: Option.Option<Falls>, at: Flat, bank: number, seed: number) {
	const site = Option.getOrUndefined(falls)
	const along = Predicate.isNotUndefined(site) ? (at.x - site.x) * site.dx + (at.z - site.z) * site.dz : 0
	const side = Predicate.isNotUndefined(site) ? (at.z - site.z) * site.dx - (at.x - site.x) * site.dz : 0
	const reach = Predicate.isNotUndefined(site) ? 1 - smooth(exactHypot(along, side), 9, 23) : 0
	const joint = reach > 0 ? noise(at.x, at.z, 2.4, seed + 21) : 0
	return {along, joint, lip: along + 0.36 * joint + 0.21 * bank, reach, side}
}

// All changes are zero before the survey cell boundary. Collapse the
// gradient of this short reach into a single lip; pinch the channel there
// and erode a wider bowl at its foot. No height contours outside the gorge.
export function sample(i: number, j: number, seed: number, round: Round) {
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
	const climate = climateAt(x, z, seed)
	const slope =
		climate.split > 0
			? exactHypot(
					survey(x + 3, z, seed).continent - survey(x - 3, z, seed).continent,
					survey(x, z + 3, seed).continent - survey(x, z - 3, seed).continent
				) / 6
			: 0
	const shelf = lerp(larger(0, p.continent * 0.39 - 3.5), larger(0, streamAt(p.continent, slope)), climate.split)
	const cut = ravine(round.falls, {x, z}, bankVar, seed)
	const gorge = cut.reach * (1 - smooth(Math.abs(cut.lip), 1.2, 3.8)) * (1 - smooth(Math.abs(cut.side), 3, 5))
	const fall = larger(gorge, climate.split * spills(p, slope))
	const plunge = cut.reach * (1 - smooth(Math.abs(cut.along + 4), 1, 5))
	const pools = (1 - smooth(Math.abs(cut.along), 17, 23)) * (1 - smooth(Math.abs(cut.side), 6, 16))
	const stream = Predicate.isNotUndefined(site)
		? lerp(shelf, site.level + site.drop * (smooth(cut.lip, -0.39, 0.41) - 0.5), pools)
		: shelf
	const valley = lerp(Math.abs(p.axis), Math.abs(cut.side + 0.43 * bankVar), cut.reach)
	const width = lerp(breadth, 2.65 + 0.37 * cut.joint + 1.54 * plunge - 0.69 * fall, cut.reach)
	// Whoever walks can wade it, but for the pools under a fall.
	const depth = 0.34 + smooth(grove, -0.12, 0.66) * 0.3 + 0.41 * cut.reach + 0.72 * plunge
	const shoal = 0.24 * grit + 0.15 * noise(x, z, 5.5, seed + 17)
	const shoreDepth = depth - smooth(valley, width * 0.24, width * 1.56) * (depth + 0.82) - shoal
	const margin = 1 - smooth(Math.abs(shoreDepth), 0.02, 0.32)
	const gravel = margin > 0 ? noise(x, z, 1.67, seed + 22) : 0
	const spur =
		cut.reach * smooth(valley, 1.15, 3.5) * smooth(cut.joint, -0.18, 0.71) * (1 - smooth(Math.abs(cut.lip), 0.6, 3.2))
	// Resistant shelves flank both the head of the plunge and narrow
	// alpine gorges. Flat caps give the hook a dry landing above the cut.
	const rimRock = cut.reach * smooth(cut.along, -3, 1)
	const gorgeWall = smooth(fold, 0.5, 0.96) * smooth(ridge * ridge, 0.3, 0.83) * (1 - climate.comb)
	const ledges = larger(rimRock, gorgeWall * (1 - cut.reach)) * smooth(valley, width * 0.84, width + 1.32)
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
	// Resistant beds crop out cut.along the tilted spine. The tilt and
	// fractured ribs keep terraces local to a face, never a global contour.
	const summit = p.continent * 0.67 + rock + knoll * 5 + grit * 0.92 + noise(p.u, p.v, 6, seed + 14) * 0.21 + ledge
	// Cut tributaries before exposing the beds. Soft rock washes out in
	// the gullies and accumulates in a broad ramp at the foot of the wall.
	const channel = 1 - smooth(gully, 0.015, 0.28)
	const eroded = summit - channel * (3 + 8 * rib) * smooth(crag, 0.02, 0.48)
	const place = {continent: p.continent, grade: slope, grit, valley: Math.abs(p.axis), x, z}
	const bench = climate.split > 0 ? shelfAt(place, seed) : 0
	const wood = climate.root > 0 ? floorAt(place, seed) : 0
	const comb = combAt({comb: climate.comb, continent: p.continent, grit, x, z}, seed)
	const relief = lerp(lerp(lerp(eroded, bench, climate.split), wood, climate.root), comb.bed, climate.comb)
	const shoreward = smooth(p.continent, -4, 8)
	const low = lerp(relief, floor, shoreward)
	const wall = smooth(valley, width + 1.55 + 2.42 * larger(rimRock, gorgeWall), width + 27 + knoll * 7 - 10 * cut.reach)
	const bared = lerp(low, lerp(relief, larger(relief, stream + 1.6), cut.reach), wall)
	const flank = lerp(bared, larger(bared, stream + 0.45 + 0.3 * grit), climate.split * sills(p, slope))
	// Apply the bedding *after* cutting the valley. Otherwise the river
	// interpolation stretches every flat cap back into a single smooth ramp.
	const bedrock = (flank + p.a * 0.044 - p.b * 0.032 + knoll * 2) / 7.6
	const fraction = bedrock - Math.floor(bedrock)
	const step = smooth(fraction + 0.16 * jutAt(x, z, seed), 0.39, 0.61) - fraction
	const apron = smooth(flank - stream, 2.4, 8.5)
	const exposed =
		(1 - climate.root) *
		(1 - climate.comb) *
		larger(smooth(crag, 0.045, 0.36), smooth(relief - low, 9, 36) * (1 - smooth(wall, 0.78, 1)))
	const height = flank + 7.6 * step * apron * exposed * (1 - cut.reach) * (0.97 - 0.31 * channel)
	const join = smooth(rim, 24, 78)
	const meadow = 1.1 + 0.055 * (rim - 20) + knoll * 0.7 + grit * 0.28
	const bank = rim >= 28 ? meadow : lerp(round.shore(x, z), meadow, smooth(rim, 20, 28))
	const bed = lerp(bank, height, join)
	const water = stream * join
	const snow = lerp(smooth(bed + grove * 6 + grit * 2, 53, 67), comb.snow, climate.comb * join)
	// Nothing grows on the slate: below -1.5 the ground is bare rock or snow.
	return {bed, fall, grove: lerp(grove, -2.5, climate.comb * join), i, j, snow, water} satisfies Knot
}

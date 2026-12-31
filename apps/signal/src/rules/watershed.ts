// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Array, Number, Option, Order, Predicate, Schema, pipe} from 'effect'

import {cirque, combAt, hollow, hollows} from './blackcomb.ts'
import {climateAt} from './climate.ts'
import {Errand} from './errand.ts'
import {exactHypot} from './exact.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from './math.ts'
import {floorAt} from './rootvault.ts'
import {shelfAt, streamAt} from './splitwater.ts'
import {PITCH, FIELD, DISTRICT, REALM, scatter, noise, survey, fieldKey} from './survey.ts'
import {gatesOf, outside, settle, shape} from './town.ts'
import {Vec} from './vector.ts'

const REACH = 3 * FIELD
export type Shore = (x: number, z: number) => number

function gorge(i: number, j: number, seed: number) {
	return {
		i,
		j,
		site: Option.getOrUndefined(
			Array.findFirst(Array.range(0, 24), k => {
				const u = i * REACH + 50 + (k % 5) * 5
				const v = j * REACH + 50 + Math.floor(k / 5) * 5
				if (larger(Math.abs(u), Math.abs(v)) < 110 || climateAt(u, v, seed).split > 0) return Option.none()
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
	const climate = climateAt(x, z, seed)
	const slope =
		climate.split > 0
			? exactHypot(
					survey(x + 3, z, seed).continent - survey(x - 3, z, seed).continent,
					survey(x, z + 3, seed).continent - survey(x, z - 3, seed).continent
				) / 6
			: 0
	const shelf = lerp(
		larger(0, p.continent * 0.39 - 3.5),
		climate.split > 0 ? larger(0, streamAt(p.continent, slope)) : 0,
		climate.split
	)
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
	const gorgeWall = smooth(fold, 0.5, 0.96) * smooth(ridge * ridge, 0.3, 0.83) * (1 - climate.comb)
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
	const eroded = summit - channel * (3 + 8 * rib) * smooth(crag, 0.02, 0.48)
	const place = {continent: p.continent, grade: slope, grit, valley: Math.abs(p.axis), x, z}
	const bench = climate.split > 0 ? shelfAt(place, seed) : 0
	const wood = climate.root > 0 ? floorAt(place, seed) : 0
	const comb = combAt({comb: climate.comb, continent: p.continent, grit, x, z}, seed)
	const relief = lerp(lerp(lerp(eroded, bench, climate.split), wood, climate.root), comb.bed, climate.comb)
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
	const exposed =
		(1 - climate.root) *
		(1 - climate.comb) *
		larger(smooth(crag, 0.045, 0.36), smooth(relief - low, 9, 36) * (1 - smooth(wall, 0.78, 1)))
	const height = flank + 7.6 * step * apron * exposed * (1 - reach) * (0.97 - 0.31 * channel)
	const join = smooth(rim, 24, 78)
	const meadow = 1.1 + 0.055 * (rim - 20) + knoll * 0.7 + grit * 0.28
	const bank = rim >= 28 ? meadow : lerp(shore(x, z), meadow, smooth(rim, 20, 28))
	const bed = lerp(bank, height, join)
	const water = stream * join
	const snow = lerp(smooth(bed + grove * 6 + grit * 2, 53, 67), comb.snow, climate.comb * join)
	// Nothing grows on the slate: below -1.5 the ground is bare rock or snow.
	return {bed, fall, grove: lerp(grove, -2.5, climate.comb * join), i, j, snow, water}
}

const Kind = Schema.Literals(['shrine', 'town', 'hamlet', 'aqueduct', 'tower'])
export type Site = {
	readonly at: SpawnPoint
	readonly key: number
	readonly kind: typeof Kind.Type
	readonly seed: number
	readonly x: number
	readonly y: number
	readonly z: number
}

type Ground = (x: number, z: number) => {readonly bed: number; readonly water: number}
const byMerit = Order.mapInput(Number.Order, (p: {readonly merit: number}) => -p.merit)
function surveySite(i: number, j: number, seed: number, read: Ground, reserved: Watershed['reserved']) {
	const roll = scatter(i, j, seed + 43)
	return pipe(
		Array.makeBy(16, k => {
			const a = i * 4 + (k % 4)
			const b = j * 4 + Math.floor(k / 4)
			const x = a * FIELD + 20
			const z = b * FIELD + 20
			const y = read(x, z).bed
			return {
				a,
				b,
				merit:
					y * 0.39 +
					scatter(a, b, seed + 44) * 7 -
					(Math.abs(x - i * DISTRICT - 80) + Math.abs(z - j * DISTRICT - 80)) * 0.12,
				x,
				y,
				z
			}
		}),
		Array.sort(byMerit),
		Array.findFirst(p => {
			if (larger(Math.abs(p.x), Math.abs(p.z)) < 70 || reserved(p.x, p.z, 22)) return Option.none()
			if (
				!Array.every([-14, 0, 14], dx =>
					Array.every([-14, 0, 14], dz => {
						const here = read(p.x + dx, p.z + dz)
						return here.bed > here.water + 0.28 && p.y > here.water + 0.55 && Math.abs(here.bed - p.y) < 7
					})
				)
			) {
				return Option.none()
			}
			const village = p.y > 29 ? 'hamlet' : 'town'
			const ruin = roll < 0.28 ? 'tower' : 'aqueduct'
			const ordinary = roll < 0.54 ? ruin : village
			const kind = (i + j + seed) % 3 === 0 ? 'shrine' : ordinary
			return Option.some<Site>({
				at: {x: p.x, y: p.y, yaw: 0, z: p.z + 6},
				key: fieldKey(p.a, p.b),
				kind,
				seed: roll,
				x: p.x,
				y: p.y,
				z: p.z
			})
		}),
		Option.getOrUndefined
	)
}

export type Waypoint = {readonly x: number; readonly y: number; readonly z: number}
export type Leg = Waypoint & {
	readonly dx: number
	readonly dy: number
	readonly dz: number
	readonly gate: boolean
	readonly length2: number
}
// How far the nearest way is and how high it runs there. Where two meet, one eases over into the other.
function roadProfile(legs: readonly Leg[], x: number, z: number) {
	const best = {d: 100, gate: false, y: 0}
	const sum = {all: 0, y: 0}
	for (const leg of legs) {
		const a = x - leg.x
		const b = z - leg.z
		const t = clamp((a * leg.dx + b * leg.dz) / leg.length2)
		const d = (a - leg.dx * t) ** 2 + (b - leg.dz * t) ** 2
		if (d < 100) {
			const weight = 1 / (d + 0.8) ** 2
			sum.all += weight
			sum.y += weight * (leg.y + leg.dy * t)
		}
		if (d < best.d) {
			best.d = d
			best.gate = leg.gate
		}
	}
	if (sum.all > 0) best.y = sum.y / sum.all
	return best
}
export function distanceToRoad(legs: readonly Leg[], x: number, z: number) {
	return Math.sqrt(roadProfile(legs, x, z).d)
}

function legOf(a: Waypoint, b: Waypoint) {
	const dx = b.x - a.x
	const dz = b.z - a.z
	return {dx, dy: b.y - a.y, dz, gate: false, length2: dx * dx + dz * dz, x: a.x, y: a.y, z: a.z} satisfies Leg
}

// The bends of a way between two points: every stretch gives way sideways to where the land lies best.
const OPEN_PASS = {east: true, high: Infinity, low: -Infinity}
function wind(map: Watershed, a: Waypoint, b: Waypoint, gates = OPEN_PASS): readonly Leg[] {
	const dx = b.x - a.x
	const dz = b.z - a.z
	const length = exactHypot(dx, dz)
	if (length <= 19.2) return [legOf(a, b)]
	const h = (a.y + b.y) * 0.5
	const shoulder = larger(0, length * 0.155 - Math.abs(a.y - b.y) * 0.5)
	const best = {cost: Infinity, x: 0, y: h, z: 0}
	const wander = scatter(Math.floor(a.x), Math.floor(b.z), map.seed) - 0.5
	forRange(-2, 3, k => {
		const turn = k * smaller(0.083, 9 / length)
		const xx = a.x + dx * 0.5 - dz * turn
		const x = gates.east ? clamp(xx, gates.low, gates.high) : xx
		const zz = a.z + dz * 0.5 + dx * turn
		const z = gates.east ? zz : clamp(zz, gates.low, gates.high)
		const point = map.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
		const y: number = point.bed
		const fall = map.gorgeAt(x, z)
		const bowl = Option.getOrUndefined(map.cirqueAt(x, z))
		const cost =
			6 * (Predicate.isUndefined(bowl) ? 0 : larger(0, 46 - exactHypot(x - bowl.at.x, z - bowl.at.z))) +
			12 * (Predicate.isUndefined(fall) ? 0 : larger(0, 20 - exactHypot(x - fall.x, z - fall.z))) +
			Math.abs(y - h) +
			12 * larger(0, point.water + 0.25 - y) +
			(map.settled(x, z, 12) ? 60 : 0) +
			// By the river nothing can be cut: cross where it runs level with the way.
			(Math.abs(survey(x, z, map.seed).axis) < 14 ? 4 * larger(0, Math.abs(y - h) - shoulder) : 0) +
			Math.abs(k - wander * 1.45) * 0.55
		if (cost < best.cost) {
			best.cost = cost
			best.x = x
			best.y = clamp(larger(y, point.water + 0.08), h - shoulder, h + shoulder)
			best.z = z
		}
	})
	return [...wind(map, a, best, gates), ...wind(map, best, b, gates)]
}

// Exit by the nearest gate, not necessarily the district border:
// a diagonal pass must not double back through its own terrace.
function linkPass(map: Watershed, site: Site, other: Site) {
	const dx = other.x - site.x
	const dz = other.z - site.z
	const east = Math.abs(dx) >= Math.abs(dz)
	const run = exactHypot(dx, dz) === 40 ? 14 : 19.2
	const u = east ? Math.sign(dx) * run : 0
	const v = east ? 0 : Math.sign(dz) * run
	const start = {x: site.x + u, y: site.y, z: site.z + v}
	const end = {x: other.x - u, y: other.y, z: other.z - v}
	if (Math.abs(site.y - other.y) > exactHypot(end.x - start.x, end.z - start.z) * 0.48) return []
	const a = east ? start.x : start.z
	const b = east ? end.x : end.z
	return [
		legOf(site, start),
		...wind(map, start, end, {east, high: larger(a, b), low: smaller(a, b)}),
		legOf(end, other)
	]
}

// The ways out of the settlements of a realm: from the ends of their lowest streets to the nearest sites on the roads.
const byCost = Order.mapInput(Number.Order, (one: {readonly cost: number}) => one.cost)
function leave(map: Watershed, i: number, j: number) {
	const town = map.townAt((i + 0.5) * REALM, (j + 0.5) * REALM)
	if (Predicate.isUndefined(town)) return []
	const sites = pipe(
		Array.range(0, 15),
		Array.map(k => map.district(4 * i + (k % 4), 4 * j + Math.floor(k / 4))),
		Array.filter(Predicate.isNotUndefined)
	)
	return Array.flatMap(town.places, wards => {
		const ways = pipe(
			gatesOf(town, wards),
			Array.flatMap(gate =>
				Array.map(sites, site => {
					const dx = site.x - gate.at.x
					const dz = site.z - gate.at.z
					const run = exactHypot(dx, dz)
					const ahead = (dx * gate.out.x + dz * gate.out.z) / run
					const climb = Math.abs(site.y - gate.at.y)
					return {
						cost: ahead > -0.2 && climb < run * 0.22 && run < 230 ? run * (1.3 - 0.3 * ahead) + climb * 1.5 : Infinity,
						gate,
						site
					}
				})
			),
			Array.filter(way => way.cost < Infinity),
			Array.sort(byCost)
		)
		const first = Array.take(ways, 1)
		const second = Array.findFirst(ways, way =>
			Array.every(first, one => wards.length > 2 && way.gate !== one.gate && way.site !== one.site)
		)
		return Array.flatMap([...first, ...Option.toArray(second)], way => {
			const free = {x: way.gate.at.x + way.gate.out.x * 15, y: way.gate.at.y, z: way.gate.at.z + way.gate.out.z * 15}
			// Into the court through the middle of its nearest side.
			const dx = free.x - way.site.x
			const dz = free.z - way.site.z
			const east = Math.abs(dx) >= Math.abs(dz)
			const court = {
				x: way.site.x + (east ? Math.sign(dx) * 19.2 : 0),
				y: way.site.y,
				z: way.site.z + (east ? 0 : Math.sign(dz) * 19.2)
			}
			return Array.map([legOf(way.gate.at, free), ...wind(map, free, court), legOf(court, way.site)], leg => ({
				...leg,
				gate: true
			}))
		})
	})
}

// Each pass belongs to its western or northern end. Bend around steep
// ribs, favouring dry saddles and the shallowest ford in a river valley.
class Roads {
	private readonly sections: {readonly i: number; readonly j: number; readonly legs: readonly Leg[]}[] = []
	private readonly map: Watershed
	private readonly links: {readonly i: number; readonly j: number; readonly legs: readonly Leg[]}[] = []
	constructor(map: Watershed) {
		this.map = map
	}
	private from(i: number, j: number) {
		const key = ((i * 37 + j) % 512) + 512
		const known = this.links[key]
		if (known?.i === i && known.j === j) return known.legs
		const site = this.map.district(i, j)
		const legs = Predicate.isUndefined(site)
			? []
			: Array.flatMap(
					[
						[1, 0],
						[0, 1]
					] as const,
					dir => {
						const other = this.map.district(i + dir[0], j + dir[1])
						return Predicate.isUndefined(other) ? [] : linkPass(this.map, site, other)
					}
				)
		this.links[key] = {i, j, legs}
		return legs
	}
	private readonly exits: {readonly i: number; readonly j: number; readonly legs: readonly Leg[]}[] = []
	// The ways out of the towns of a realm.
	private out(i: number, j: number) {
		const key = ((i * 11 + j) % 128) + 128
		const known = this.exits[key]
		if (known?.i === i && known.j === j) return known.legs
		const legs = leave(this.map, i, j)
		this.exits[key] = {i, j, legs}
		return legs
	}
	field(i: number, j: number) {
		const key = ((i * 43 + j) % 2048) + 2048
		const section = this.sections[key]
		if (section?.i === i && section.j === j) return section.legs
		const a = Math.floor(i / 4)
		const b = Math.floor(j / 4)
		const legs = Array.filter(
			[
				...Array.flatMap(Array.range(Number.decrement(a), Number.increment(a)), u =>
					Array.flatMap(Array.range(Number.decrement(b), Number.increment(b)), v => this.from(u, v))
				),
				...Array.flatMap(Array.range(Math.floor(Number.decrement(i) / 16), Math.floor(Number.increment(i) / 16)), u =>
					Array.flatMap(Array.range(Math.floor(Number.decrement(j) / 16), Math.floor(Number.increment(j) / 16)), v =>
						this.out(u, v)
					)
				)
			],
			leg =>
				Math.abs(leg.x + leg.dx * 0.5 - i * FIELD - 20) < 36 && Math.abs(leg.z + leg.dz * 0.5 - j * FIELD - 20) < 36
		)
		this.sections[key] = {i, j, legs}
		return legs
	}
}

export class Watershed {
	readonly roads = new Roads(this)
	private readonly districts: {readonly i: number; readonly j: number; readonly site: ReturnType<typeof surveySite>}[] =
		[]
	district(i: number, j: number) {
		const key = ((i * 37 + j) % 512) + 512
		const known = this.districts[key]
		if (known?.i === i && known.j === j) return known.site
		const site = surveySite(
			i,
			j,
			this.seed,
			(x, z) => this.raw(Math.floor(x / PITCH), Math.floor(z / PITCH)),
			(x, z, m) => this.reserved(x, z, m)
		)
		this.districts[key] = {i, j, site}
		return site
	}
	private readonly realms: {
		readonly i: number
		readonly j: number
		readonly work: ReturnType<Watershed['settling']>
	}[] = [];
	// What one realm holds: a bowl under a ridge, its towns, or neither.
	private *survey(i: number, j: number) {
		const bowl = cirque(i, j, this.seed)
		yield
		const town = yield* settle(i, j, this.seed, {
			bowl,
			read: (x, z) => this.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
		})
		return {bowl, town}
	}
	private settling(i: number, j: number) {
		return new Errand(this.survey(i, j))
	}
	realm(x: number, z: number) {
		const i = Math.floor(x / REALM)
		const j = Math.floor(z / REALM)
		const key = ((i * 11 + j) % 128) + 128
		const known = this.realms[key]
		if (known?.i === i && known.j === j) return known.work
		const work = this.settling(i, j)
		this.realms[key] = {i, j, work}
		return work
	}
	townAt(x: number, z: number) {
		return Option.getOrUndefined(this.realm(x, z).value.town)
	}
	cirqueAt(x: number, z: number) {
		return this.realm(x, z).value.bowl
	}
	reserved(x: number, z: number, margin: number) {
		return this.settled(x, z, margin) || Option.exists(this.cirqueAt(x, z), bowl => hollows(bowl, x, z, margin))
	}
	settled(x: number, z: number, margin: number) {
		const place = this.townAt(x, z)
		return Predicate.isNotUndefined(place) && outside(place, x, z) < margin
	}
	raw(i: number, j: number) {
		return sample(i, j, this.seed, this.shore, this.gorgeAt(i * PITCH, j * PITCH))
	}

	// A staggered watch line: diagonally adjacent fields are 56.6 m
	// apart. Pick a dry shelf before grading it; never dam a channel.
	private readonly stations: {readonly at: Option.Option<Waypoint>; readonly i: number; readonly j: number}[] = []
	// oxlint-disable-next-line @deslop/lint/no-redundant-annotation -- Break the mutual inference cycle with station (TS7023).
	private gap(i: number, j: number): boolean {
		// Only the intervening fields consult neighbours, so the survey
		// terminates even across cache eviction and negative coordinates.
		if ((i + j) % 2 === 0) return true
		return (
			Array.countBy(
				[
					[1, 0],
					[-1, 0],
					[0, 1],
					[0, -1]
				] as const,
				shift => {
					const a = i + shift[0]
					const b = j + shift[1]
					return (
						this.district(Math.floor(a / 4), Math.floor(b / 4))?.key !== fieldKey(a, b) &&
						Predicate.isUndefined(this.station(a, b))
					)
				}
			) >= 2
		)
	}
	station(i: number, j: number) {
		const key = ((i * 43 + j) % 2048) + 2048
		const known = this.stations[key]
		if (known?.i === i && known.j === j) return Option.getOrUndefined(known.at)
		const x = i * FIELD + 20
		const z = j * FIELD + 20
		const site = this.district(Math.floor(i / 4), Math.floor(j / 4))
		const at =
			site?.key === fieldKey(i, j) ||
			this.reserved(x, z, 12) ||
			larger(Math.abs(x), Math.abs(z)) < 40 ||
			!this.gap(i, j)
				? Option.none<Waypoint>()
				: Array.findFirst(Array.range(0, 20), k => {
						const radius = k < 5 ? 4 : 10
						const u = x + radius * Number.decrement(2 * scatter(i, j, this.seed + 1200 + k))
						const v = z + radius * Number.decrement(2 * scatter(i, j, this.seed + 1300 + k))
						const fall = this.gorgeAt(u, v)
						if (Predicate.isNotUndefined(fall) && exactHypot(u - fall.x, v - fall.z) < 19) return Option.none()
						const a = Math.floor(u / PITCH)
						const b = Math.floor(v / PITCH)
						const p = this.raw(a, b)
						if (p.bed < p.water + 0.55) return Option.none()
						return Array.every([-5, 5], dx =>
							Array.every([-5, 5], dz => {
								const q = this.raw(a + dx, b + dz)
								return Math.abs(p.bed - q.bed) < (k < 13 ? 3 : 8) && q.bed > q.water + 0.18 && p.bed > q.water + 0.42
							})
						)
							? Option.some({x: u, y: p.bed, z: v})
							: Option.none()
					})
		this.stations[key] = {at, i, j}
		return Option.getOrUndefined(at)
	}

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
	private gradeStation(x: number, z: number, node: ReturnType<typeof sample>) {
		const station = this.station(Math.floor(x / FIELD), Math.floor(z / FIELD))
		if (Predicate.isNotUndefined(station)) {
			const r = exactHypot(x - station.x, z - station.z)
			if (r < 12) {
				// Fade fill on the bank, not at a binary wet/dry boundary.
				// Cap the cut too: a lookout must not shear a mountain in half.
				const freeboard = larger(0, node.bed - node.water - 0.12)
				const lift = clamp(station.y - node.bed, -smaller(freeboard, 4), smaller(freeboard, 4))
				return node.bed + lift * (1 - smooth(r, 7, 12))
			}
		}
		return node.bed
	}
	// No location is a cache key by itself. A collision, eviction or a teleport
	// can only cost another evaluation, never return somebody else's terrain.
	node(i: number, j: number) {
		const key = (Math.imul(i, 31_337) + Math.imul(j, 1319) + 2 ** 32) % 65_536
		const known = this.samples[key]
		if (Predicate.isNotUndefined(known) && known.i === i && known.j === j) return known
		const fresh = this.raw(i, j)
		// Cut and fill the court on the shared lattice, never a floating
		// floor above the heightfield. Feather into the hill before the seam.
		const x = i * PITCH
		const z = j * PITCH
		// Grade the actual bed through the pass, leaving the plunge and
		// Lagoon shore alone. Shallow stone fords, never elevated decks.
		// The bowl first: a road along its rim is graded into it.
		const bowl = Option.getOrUndefined(this.cirqueAt(x, z))
		if (Predicate.isNotUndefined(bowl)) {
			const cut = hollow(bowl, x, z, fresh, this.seed)
			fresh.bed = cut.bed
			fresh.snow = cut.snow
		}
		const place = this.townAt(x, z)
		if (Predicate.isNotUndefined(place)) {
			const shaped = shape(place, x, z, {axis: survey(x, z, this.seed).axis, bed: fresh.bed, water: fresh.water})
			fresh.bed = shaped.bed
			fresh.water = shaped.water
		}
		const away = Predicate.isUndefined(place) ? 100 : outside(place, x, z)
		const open = smooth(away, 0.4, 15)
		if (larger(Math.abs(x), Math.abs(z)) > 32 && fresh.fall === 0 && open > 0) {
			if (open === 1) fresh.bed = this.gradeStation(x, z, fresh)
			const road = roadProfile(this.roads.field(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z)
			if (road.d < 100) {
				// A road passes a town at a distance, unless it leads into it.
				const kept = road.gate ? smooth(away, 0.4, 2) : smooth(away, 2, 9)
				// A ford keeps to the river's level. Away from it the way climbs a shelf in a cutting of its own.
				const inland = Math.abs(survey(x, z, this.seed).axis) > 9
				const height = inland ? road.y : larger(fresh.water - 0.06, road.y)
				fresh.bed = lerp(
					height,
					fresh.bed,
					1 - kept * (1 - smooth(Math.sqrt(road.d), 1.85, clamp(3.4 + 0.9 * Math.abs(height - fresh.bed), 5, 10)))
				)
				if (inland) fresh.water = smaller(fresh.water, Number.decrement(fresh.bed))
			}
		}
		const site = this.district(Math.floor(x / DISTRICT), Math.floor(z / DISTRICT))
		if (Predicate.isNotUndefined(site)) {
			const radius = larger(Math.abs(x - site.x), Math.abs(z - site.z))
			if (radius < 20) fresh.bed = lerp(site.y, fresh.bed, smooth(radius, 14, 20))
		}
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

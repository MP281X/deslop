import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {FIELD_RINGS, STEP_HEIGHT, gripOn} from './land.ts'
import type {Encounter, IronRing, Land, SpawnPoint} from './land.ts'
import {forRange, larger, smaller, smooth} from './math.ts'
import {LOW_BEND, RING_SEARCH, shoulderOf} from './passage.ts'
import {buildings, courses} from './sites.ts'
import type {Solid} from './solid.ts'
import {Cut, makeBox, makePost} from './solid.ts'
import {Vec} from './vector.ts'
import type {Site} from './watershed.ts'
import {basin, distanceToRoad, DISTRICT, FIELD, fieldKey, scatter, Watershed, WORLD_SEED} from './watershed.ts'

const AXES = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1]
] as const

export type Feature = {readonly ring: Option.Option<IronRing>; readonly seed: number; readonly solid: Solid}
type Field = {
	readonly features: readonly Feature[]
	readonly fight: Option.Option<Encounter>
	readonly i: number
	readonly j: number
	readonly rings: readonly IronRing[]
	readonly roads: ReturnType<Watershed['roads']['field']>
	readonly site: ReturnType<Watershed['district']>
	readonly walls: readonly Solid[]
}
function clear(land: Watershed, x: number, z: number, r: number) {
	const y = land.read(x, z, 'bed')
	return (
		y > land.read(x, z, 'water') + 0.2 &&
		Array.every(AXES, pair => {
			const [a, b] = pair
			const xx = x + r * a
			const zz = z + r * b
			const h = land.read(xx, zz, 'bed')
			return Math.abs(h - y) < r * 0.32 && h > land.read(xx, zz, 'water') + 0.1
		})
	)
}

// A bank may rise across a tread even when its centre is clear.
// Check the full block, including its rotated ends, against both surfaces.
function deckLevel(
	land: Watershed,
	x: number,
	z: number,
	cos: number,
	sin: number,
	block: {readonly half: number; readonly width: number}
) {
	const high = {y: -Infinity}
	for (const along of [-block.half, 0, block.half]) {
		forRange(-5, 6, k => {
			const side = (k * block.width) / 5
			const u = x + along * cos - side * sin
			const v = z + along * sin + side * cos
			high.y = larger(high.y, larger(land.read(u, v, 'bed'), land.read(u, v, 'water')))
		})
	}
	return high.y + 0.09
}

// A single arch at the old gates. Each voussoir is a walkable solid;
// below the deck, the intrados rises more steeply than the paving.
function gate(land: Watershed, from: Vec, to: Vec, angle: number, seed: number) {
	const length = from.distance(to)
	const cos = exactCos(angle)
	const sin = exactSin(angle)
	const n = Math.ceil(length / 0.52)
	const half = exactHypot(to.x - from.x, to.z - from.z) / (2 * n) + 0.003
	const width = 1.24
	const blocks = Array.makeBy(n, index => {
		const t = (index + 0.5) / n
		const point = new Vec().between(from, to, t)
		const high = deckLevel(land, point.x, point.z, cos, sin, {half, width})
		const arc = 4 * t * (1 - t)
		const top = larger(high, point.y + 0.08 + arc * 0.94)
		return {
			ring: Option.none<IronRing>(),
			seed,
			solid: makeBox({
				a: angle,
				hx: half,
				hz: width,
				name: 'causeway',
				x: point.x,
				y0: top - 0.38 - 1.6 * (1 - arc) ** 2,
				y1: top,
				z: point.z
			})
		}
	})
	if (
		!Array.every(
			blocks,
			(block, k) =>
				Math.abs(block.solid.y1 - (blocks[Number.decrement(k)]?.solid.y1 ?? from.y)) <= STEP_HEIGHT &&
				(k !== Number.decrement(n) || Math.abs(block.solid.y1 - to.y) <= STEP_HEIGHT)
		)
	) {
		return []
	}
	const columns = Array.flatMap([from, to], bank =>
		Array.map([-1, 1], sign => {
			const x = bank.x - 1.69 * sign * sin
			const z = bank.z + 1.69 * sign * cos
			return {
				ring: Option.none<IronRing>(),
				seed,
				solid: makeBox({
					a: angle,
					hx: 0.4,
					hz: 0.4,
					name: 'column',
					x,
					y0: Number.decrement(land.read(x, z, 'bed')),
					y1: bank.y + 3.6 + sign * seed,
					z
				})
			}
		})
	)
	return [...blocks, ...columns]
}

function crossing(land: Watershed, x: number, z: number, seed: number, rim = Option.none<number>()) {
	const bed = land.read(x, z, 'bed')
	const water = land.read(x, z, 'water')
	if (water < bed + 0.18 || water - bed > 2.6 || water < 0.3) return []
	return pipe(
		Array.range(0, 5),
		Array.findFirst(k => {
			const angle = (Option.getOrUndefined(rim) ?? (seed * Math.PI) / 6) + (k * Math.PI) / 6
			const cos = exactCos(angle)
			const sin = exactSin(angle)
			function bank(sign: number) {
				return Option.getOrUndefined(
					Array.findFirst(Array.range(3, 10), r => {
						const u = x + sign * cos * r
						const v = z + sign * sin * r
						if (
							Math.floor((u - 2.45) / FIELD) !== Math.floor((u + 2.45) / FIELD) ||
							Math.floor((v - 2.45) / FIELD) !== Math.floor((v + 2.45) / FIELD) ||
							Math.floor(u / FIELD) !== Math.floor(x / FIELD) ||
							Math.floor(v / FIELD) !== Math.floor(z / FIELD) ||
							!clear(land, u, v, 0.86)
						) {
							return Option.none()
						}
						const y = land.read(u, v, 'bed')
						return y > water + 0.24 && y < water + 5 ? Option.some(new Vec(u, y, v)) : Option.none()
					})
				)
			}
			const left = bank(-1)
			const right = bank(1)
			if (Predicate.isUndefined(left) || Predicate.isUndefined(right) || Math.abs(left.y - right.y) > 2.8) {
				return Option.none()
			}
			// Leave room for the shoulders and the rope (on opposite sides
			// of the flight line), in both directions. Reserve it before trees.
			if (!land.clears(left, right, LOW_BEND + Math.abs(left.y - right.y) * 0.5)) return Option.none()
			if (Option.isNone(rim) && seed < 0.045 && left.distance(right) > 9) {
				const arch = gate(land, left, right, angle, seed)
				if (Array.isArrayNonEmpty(arch)) return Option.some<Feature[]>(arch)
			}
			function anchor(from: Vec, to: Vec, sign: number) {
				const u = to.x - sign * sin * 1.35
				const v = to.z + sign * cos * 1.35
				const y = land.read(u, v, 'bed')
				if (y < land.read(u, v, 'water') + 0.25 || Math.abs(y - to.y) > 0.48) return Option.none()
				const solid = makeBox({
					a: angle,
					hx: 0.31,
					hz: 0.31,
					name: 'anchor',
					stand: false,
					x: u,
					y0: y - 1.6,
					y1: y + 1.96,
					z: v
				})
				const out = new Vec(sign * cos, 0, sign * sin)
				const at = gripOn(solid, out)
				if (!land.clears(shoulderOf(from, new Vec()), at, 0)) return Option.none()
				return Option.some({ring: Option.some({at, out, to}), seed, solid})
			}
			const pair = Array.getSomes([anchor(right, left, 1), anchor(left, right, -1)])
			return pair.length === 2 ? Option.some<Feature[]>(pair) : Option.none()
		}),
		Option.getOrElse(() => Array.empty<Feature>())
	)
}

function slopeAt(land: Watershed, u: number, v: number) {
	return (
		exactHypot(
			land.read(u + 1.5, v, 'bed') - land.read(u - 1.5, v, 'bed'),
			land.read(u, v + 1.5, 'bed') - land.read(u, v - 1.5, 'bed')
		) / 3
	)
}

function dryBank(land: Watershed, u: number, v: number) {
	return (
		land.read(u, v, 'bed') >= land.read(u, v, 'water') + 0.48 &&
		Array.every(AXES, pair => {
			const [a, b] = pair
			const xx = u + 1.35 * a
			const zz = v + 1.35 * b
			return land.read(xx, zz, 'bed') >= land.read(xx, zz, 'water') + 0.18
		})
	)
}

function treeSpecies(grove: number, y: number, variant: number) {
	if (y > 30 + grove * 14) return 'pine'
	const roll = (variant * 3.7 + grove * 1.3) % 1
	if (roll < 0.36) return 'oak'
	if (roll < 0.68) return 'orchard'
	return 'birch'
}

function makeRock(
	spot: {readonly seed: number; readonly u: number; readonly v: number; readonly y: number},
	options: {readonly shore: boolean; readonly snow: number; readonly variant: number}
) {
	const hx = options.shore ? 0.62 + options.variant * 0.76 : 0.72 + options.variant * 0.96
	const hz = options.shore ? 0.54 + options.variant * 0.58 : 0.64 + spot.seed * 0.74
	const rawH = options.shore ? 0.3 + options.variant * 0.46 : 0.42 + options.variant * (0.76 + 0.48 * options.snow)
	// Keep broad grounded Miyazaki boulder proportions (never tall upright pointed monoliths).
	const h = smaller(larger(hx, hz) * 0.88, rawH)
	return {
		ring: Option.none<IronRing>(),
		seed: options.variant,
		solid: makeBox({
			a: options.variant * 3,
			hx,
			hz,
			name: 'outcrop',
			x: spot.u,
			y0: spot.y - 2,
			y1: spot.y + h,
			z: spot.v
		})
	}
}

function floraOrStone(
	land: Watershed,
	spot: {readonly seed: number; readonly u: number; readonly v: number},
	rolls: {readonly roll: number; readonly variant: number}
) {
	const y = land.read(spot.u, spot.v, 'bed')
	const wet = land.read(spot.u, spot.v, 'water')
	const grove = land.read(spot.u, spot.v, 'grove')
	const snow = land.read(spot.u, spot.v, 'snow')
	const slope = slopeAt(land, spot.u, spot.v)
	// Exposed irregular shoreline & shallow-water stones (A.png / B.png).
	if (wet > y - 0.16 && wet - y < 0.56) {
		if (slope <= 0.4 && rolls.roll < 0.24) {
			return Option.some(makeRock({...spot, y}, {shore: true, snow, variant: rolls.variant}))
		}
		return Option.none()
	}
	if (y < wet + 0.06) return Option.none()
	if (rolls.roll < 0.072 + snow * 0.077) {
		return slope <= 0.48
			? Option.some(makeRock({...spot, y}, {shore: false, snow, variant: rolls.variant}))
			: Option.none()
	}
	// Ground trees strictly on dry, non-steep banks (zero trees inside water or on sheer cliffs).
	const site = land.gorgeAt(spot.u, spot.v)
	if (Predicate.isNotUndefined(site) && exactHypot(site.x - spot.u, site.z - spot.v) < 10) return Option.none()
	if (rolls.roll > 0.21 + grove * 0.78 - snow * 0.48 || slope > 0.46 || !dryBank(land, spot.u, spot.v)) {
		return Option.none()
	}
	const treeHeight = y > 30 + grove * 14 ? 6 + rolls.variant * 7 : 3.3 + rolls.variant * 4
	return Option.some({
		ring: Option.none<IronRing>(),
		seed: rolls.variant,
		solid: makePost({
			name: treeSpecies(grove, y, rolls.variant),
			r: 0.14 + rolls.variant * 0.26,
			x: spot.u,
			y0: Number.decrement(y),
			y1: y + treeHeight,
			z: spot.v
		})
	})
}

function encampment(
	land: Watershed,
	roads: Field['roads'],
	spot: {readonly camp: boolean; readonly cx: number; readonly cz: number; readonly seed: number},
	pick: (k: number) => number
) {
	const placed = Array.empty<Feature>()
	forRange(0, spot.camp ? 4 : 3, k => {
		const angle = spot.seed * 6 + k * 0.62
		const u = spot.cx + 5.2 * exactCos(angle)
		const v = spot.cz + 5.2 * exactSin(angle)
		if (distanceToRoad(roads, u, v) < 3.4 || !clear(land, u, v, 1.3)) return
		const base = land.read(u, v, 'bed')
		const lamp = spot.camp && Array.isArrayEmpty(placed)
		const solid = makeBox({
			a: angle,
			hx: 0.43,
			hz: lamp ? 0.43 : 1.04,
			name: lamp ? 'lantern' : 'ruin',
			x: u,
			y0: base - (lamp ? 0.18 : 0.75),
			y1: base + (lamp ? 2.1 : 0.66 + pick(k + 90) * 1.25),
			z: v
		})
		if (
			Array.every(solid.outline, corner => {
				const h = land.read(corner.x, corner.z, 'bed')
				return h >= solid.y0 && h < solid.y1 && h > land.read(corner.x, corner.z, 'water') + 0.1
			})
		) {
			placed[placed.length] = {ring: Option.none(), seed: pick(80 + k), solid}
		}
	})
	return placed
}

function field(land: Watershed, i: number, j: number, roads: Field['roads']) {
	const court = land.district(Math.floor(i / 4), Math.floor(j / 4))
	if (court?.key === fieldKey(i, j)) {
		const features = buildings(court, land)
		return {
			features,
			fight: Option.some({at: court.at, kind: Math.floor(court.seed * 4), radius: 24, sand: false, stays: true}),
			i,
			j,
			rings: Array.getSomes(Array.map(features, Struct.get('ring'))),
			roads,
			site: court,
			walls: Array.flatMap(features, courses)
		}
	}
	const seed = scatter(i, j, land.seed)
	const x = i * FIELD
	const z = j * FIELD

	function pick(k: number) {
		return scatter(i, j, land.seed + k)
	}
	const site = land.gorgeAt(x + 20, z + 20)
	const rim =
		Predicate.isNotUndefined(site) && Math.abs(site.x - x - 20) < 13 && Math.abs(site.z - z - 20) < 13
			? crossing(land, site.x + site.dx * 4, site.z + site.dz * 4, seed, Option.some(exactAtan2(site.dx, -site.dz)))
			: []
	const other =
		!Array.isArrayNonEmpty(rim) && seed < 0.78
			? pipe(
					Array.range(0, 21),
					Array.findFirst(k => {
						const u = x + 14 + 12 * pick(k + 10)
						const v = z + 14 + 12 * pick(k + 40)
						if (larger(Math.abs(u), Math.abs(v)) < 40) return Option.none()
						const deck = crossing(land, u, v, seed)
						return Array.isArrayNonEmpty(deck) ? Option.some(deck) : Option.none()
					}),
					Option.getOrElse(() => Array.empty<Feature>())
				)
			: Array.empty<Feature>()
	const span = [...rim, ...other]
	const rings = Array.getSomes(Array.map(span, Struct.get('ring')))
	const first = rings[0]?.to
	const last = rings[1]?.to
	function freeOf(list: readonly Feature[], u: number, v: number, r: number) {
		return (
			larger(Math.abs(u), Math.abs(v)) > 29 &&
			(Predicate.isUndefined(first) ||
				Predicate.isUndefined(last) ||
				u < smaller(first.x, last.x) - r - 2 ||
				u > larger(first.x, last.x) + r + 2 ||
				v < smaller(first.z, last.z) - r - 2 ||
				v > larger(first.z, last.z) + r + 2) &&
			Array.every(list, f => {
				const reach = r + f.solid.far
				return Math.abs(f.solid.centre.x - u) > reach || Math.abs(f.solid.centre.z - v) > reach
			})
		)
	}
	const cx = x + 10 + pick(2) * 20
	const cz = z + 10 + pick(3) * 20
	const clearSite = freeOf(span, cx, cz, 8) && clear(land, cx, cz, 3.8)
	const fight =
		clearSite && pick(6) < 0.47
			? Option.some<Encounter>({
					at: {x: cx, y: land.read(cx, cz, 'bed'), yaw: 6.28 * seed, z: cz},
					kind: Math.floor(pick(4) * 4),
					radius: 14,
					sand: false,
					stays: true
				})
			: Option.none<Encounter>()
	const camp = Option.isSome(fight) && distanceToRoad(roads, cx, cz) < 10
	const ruins =
		clearSite && (Option.isSome(fight) || pick(5) < 0.16) ? encampment(land, roads, {camp, cx, cz, seed}, pick) : []
	const placed = [...span, ...ruins]
	forRange(0, 36, k => {
		const u = x + 2.6 + (k % 6) * 5.9 + pick(k + 120) * 4.5
		const v = z + 2.6 + Math.floor(k / 6) * 5.9 + pick(k + 170) * 4.5
		if (
			distanceToRoad(roads, u, v) < 3.6 ||
			!freeOf(placed, u, v, 2.1) ||
			(Option.isSome(fight) && (u - cx) ** 2 + (v - cz) ** 2 < 31)
		) {
			return
		}
		Option.map(floraOrStone(land, {seed, u, v}, {roll: pick(k + 220), variant: pick(k + 270)}), item => {
			placed[placed.length] = item
		})
	})
	const features = Array.filter(
		placed,
		(item, index) => index < span.length || slopeAt(land, item.solid.centre.x, item.solid.centre.z) <= 0.48
	)
	return {features, fight, i, j, rings, roads, site: undefined, walls: Array.flatMap(features, courses)}
}

// Two stable hook addresses per field. Natural holds are not rendered as
// hardware: the sign sits on the existing crown, parapet or break of slope.
function holds(map: Watershed, cell: Field) {
	if (Array.isReadonlyArrayNonEmpty(cell.rings)) return cell.rings
	const targets = Array.getSomes([
		Array.findFirst(cell.walls, wall => {
			if (wall.name !== 'ruin' && wall.name !== 'tower' && wall.name !== 'arcade') return Option.none()
			const x: number = wall.centre.x
			const z: number = wall.centre.z
			if (
				wall.y1 < Number.increment(map.read(x, z, 'bed')) ||
				Array.some(cell.walls, other => other.y1 > wall.y1 && other.covers(x, z))
			) {
				return Option.none()
			}
			const out = wall.axes[2]
			return Option.some({at: gripOn(wall, out), out, to: new Vec(x, wall.y1, z)})
		}),
		// A dry lip with a level landing and at least three metres of relief.
		Array.findFirst([10, 20, 30], dx => {
			const x = cell.i * FIELD + dx
			const z = cell.j * FIELD + 20
			const y = map.read(x, z, 'bed')
			return Array.findFirst(AXES, pair => {
				const [u, v] = pair
				if (map.read(x + u * 6, z + v * 6, 'bed') >= y - 3 || !clear(map, x, z, 1) || basin(x, z)) return Option.none()
				const out = new Vec(u, 0, v)
				const lip = new Vec(x + u, map.read(x + u, z + v, 'bed'), z + v)
				return Option.some({at: gripOn(lip, out), out, to: new Vec(x, y, z)})
			})
		})
	])
	const trees = pipe(
		cell.walls,
		Array.filter(tree => tree.radius > 0 && tree.y1 - tree.y0 >= 7),
		Array.take(2 - targets.length)
	)
	return [
		...targets,
		...Array.map(trees, (tree, k) => {
			// Stop beside the trunk under a high limb, then vault clear.
			const out = new Vec(k === 0 ? 1 : -1, 0, 0)
			const x = tree.centre.x + out.x * 1.35
			const z: number = tree.centre.z
			return {at: gripOn(tree, out), out, to: new Vec(x, tree.y1 - 3, z)}
		})
	]
}

function residue(i: number) {
	return ((i % 8) + 8) % 8
}

function addressedCell(value: number, index: number) {
	const low = Math.floor((value - RING_SEARCH) / FIELD)
	return low + residue(index - low)
}

function fieldPlace(i: number, j: number) {
	return ((Math.imul(i, 37) + j) % 1024) + 1024
}

export class Country {
	readonly map: Watershed

	private readonly fields: (Field & {readonly holds: readonly IronRing[]})[] = []
	constructor(shore: (x: number, z: number) => number, seed = WORLD_SEED) {
		this.map = new Watershed(seed, shore)
	}
	field(i: number, j: number) {
		const found = this.surveyed(i, j)
		if (Predicate.isNotUndefined(found)) return found
		const cell = field(this.map, i, j, this.map.roads.field(i, j))
		const fresh = {...cell, holds: holds(this.map, cell)}
		this.fields[fieldPlace(i, j)] = fresh
		return fresh
	}
	// Only what somebody has already been near. Asking surveys nothing.
	surveyed(i: number, j: number) {
		const found = this.fields[fieldPlace(i, j)]
		return found?.i === i && found.j === j ? found : undefined
	}
	// The wire carries one byte. Absolute field residues (rather than
	// discovery order) keep the target stable across a border and replay.
	// Within rope range only one of each 8x8 residue can ever be seen.
	ringsNear(x: number, z: number) {
		return Array.flatMap(Array.range(Math.floor((x - RING_SEARCH) / FIELD), Math.floor((x + RING_SEARCH) / FIELD)), i =>
			Array.flatMap(Array.range(Math.floor((z - RING_SEARCH) / FIELD), Math.floor((z + RING_SEARCH) / FIELD)), j => {
				const slot = residue(i) * 8 + residue(j)
				return Array.map(this.field(i, j).holds, (ring, index) => ({nth: FIELD_RINGS + slot * 2 + index, ring}))
			})
		)
	}
	// Resolve a wire address without enumerating every candidate again.
	hold(x: number, z: number, nth: number) {
		const slot = Math.floor((nth - FIELD_RINGS) / 2)
		return this.field(addressedCell(x, Math.floor(slot / 8)), addressedCell(z, slot % 8)).holds[nth % 2]
	}
	// Packed country keys start at 2, above the landmark slots.
	// The packed cell, not a resident array index, survives eviction and replay.
	watch(x: number, z: number, see: (fight: Encounter, key: number) => void) {
		const i = Math.floor((x - 30) / FIELD)
		const j = Math.floor((z - 30) / FIELD)
		forRange(i, Number.increment(Math.floor((x + 30) / FIELD)), a => {
			forRange(j, Number.increment(Math.floor((z + 30) / FIELD)), b => {
				Option.map(this.field(a, b).fight, fight => see(fight, fieldKey(a, b)))
			})
		})
	}
	site(key: number) {
		const i = Math.floor((key - 2) / 67_108_864)
		const site = this.map.district(
			Math.floor((i - 33_554_432) / 4),
			Math.floor((key - 2 - i * 67_108_864 - 33_554_432) / 4)
		)
		return site?.key === key ? site : undefined
	}
	nearby(x: number, z: number, r: number, visit: (site: Site) => void) {
		forRange(Math.floor((x - r) / DISTRICT), Number.increment(Math.floor((x + r) / DISTRICT)), i => {
			forRange(Math.floor((z - r) / DISTRICT), Number.increment(Math.floor((z + r) / DISTRICT)), j => {
				const site = this.map.district(i, j)
				if (Predicate.isNotUndefined(site) && exactHypot(site.x - x, site.z - z) <= r) visit(site)
			})
		})
	}
	fight(key: number) {
		const i = Math.floor((key - 2) / 67_108_864)
		return Option.getOrUndefined(this.field(i - 33_554_432, key - 2 - i * 67_108_864 - 33_554_432).fight)
	}
	private foreground(from: Vec, to: Vec, distance: number) {
		const cut = new Cut()
		const end = new Vec().between(from, to, 35 / distance)
		const mx = (from.x + end.x) / 2
		const mz = (from.z + end.z) / 2
		return Array.some(Array.range(Math.floor((mx - 20) / FIELD), Math.floor((mx + 20) / FIELD)), i =>
			Array.some(Array.range(Math.floor((mz - 20) / FIELD), Math.floor((mz + 20) / FIELD)), j =>
				Array.some(this.field(i, j).walls, wall => cut.through(wall, from, end, 0.35))
			)
		)
	}
	start(random: number, accept: (at: SpawnPoint) => boolean) {
		return Array.findFirst(Array.range(0, 127), k => {
			const x = (scatter(random, k, 17) - 0.5) * 4096
			const z = (scatter(random, k, 23) - 0.5) * 4096
			if (basin(x, z) || !clear(this.map, x, z, 2)) return Option.none()
			const y = this.map.read(x, z, 'bed')
			const spot = {x, y, yaw: 0, z}
			if (!accept(spot)) return Option.none()
			// Look out over a real approach, not the blind side of a ridge.
			const view = {score: Infinity}
			this.nearby(x, z, 190, site => {
				const d = exactHypot(site.x - x, site.z - z)
				const score = d + (site.kind === 'shrine' ? 0 : 90)
				if (d < 48 || score >= view.score || Math.abs(site.y - y) > d * 0.16) return
				// An arcade seen end-on reads as a single post.
				if ((site.kind === 'shrine' || site.kind === 'aqueduct') && Math.abs(site.z - z) < d * 0.33) return
				const top = new Vec(site.x, site.y + 9, site.z)
				const from = new Vec(x, y + 1.9, z)
				if (!this.map.clears(from, top, 0) || this.foreground(from, top, d)) return
				view.score = score
				spot.yaw = exactAtan2(site.x - x, site.z - z)
			})
			return view.score < Infinity ? Option.some(spot) : Option.none()
		})
	}
	land(lagoon: Land) {
		const ground: Land['ground'] = (x, z) => (basin(x, z) ? lagoon.ground(x, z) : this.map.read(x, z, 'bed'))

		return {
			...lagoon,
			country: Option.some(this),
			exposure: (x, z, y) => smooth(y, 2, 58) * (1 - smaller(0.65, larger(0, this.map.read(x, z, 'grove')))),
			floor: (x, z, y) => {
				if (basin(x, z)) return lagoon.floor(x, z, y)
				const base = ground(x, z)
				const ceiling = y + STEP_HEIGHT
				if (base > ceiling) return Infinity
				const best = {height: base}
				for (const solid of this.field(Math.floor(x / FIELD), Math.floor(z / FIELD)).walls) {
					if (solid.stand && solid.y1 <= ceiling && solid.y1 > best.height && solid.covers(x, z)) {
						best.height = solid.y1
					}
				}
				return best.height
			},
			ground,
			near: (x, z, r) => {
				const walls = larger(Math.abs(x), Math.abs(z)) < r + 26 ? [...lagoon.near(x, z, r)] : Array.empty<Solid>()
				forRange(Math.floor((x - r) / FIELD), Number.increment(Math.floor((x + r) / FIELD)), i => {
					forRange(Math.floor((z - r) / FIELD), Number.increment(Math.floor((z + r) / FIELD)), j => {
						for (const solid of this.field(i, j).walls) {
							if (solid.x0 < x + r && solid.x1 > x - r && solid.z0 < z + r && solid.z1 > z - r) {
								walls[walls.length] = solid
							}
						}
					})
				})
				return walls
			},
			surface: (x, z, y) => {
				if (basin(x, z) || y > ground(x, z) + 0.07) return 'stone'
				if (distanceToRoad(this.field(Math.floor(x / FIELD), Math.floor(z / FIELD)).roads, x, z) < 1.25) return 'stone'
				return y - this.map.read(x, z, 'water') < 0.7 ? 'sand' : 'earth'
			},
			water: (x, z) => (basin(x, z) ? 0 : this.map.read(x, z, 'water'))
		} satisfies Land
	}
}

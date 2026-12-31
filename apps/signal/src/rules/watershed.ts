// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Array, Iterable, MutableHashMap, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Biome, Falls, Knot, Shore} from './biome.ts'
import {exactHypot} from './exact.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, ease, forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Flat, Spot} from './math.ts'
import type {SettlementName} from './settlements.ts'
import {Vec} from './vector.ts'

// Fields in a row of the country, so that a field's address is one number, exact in a double. 0 and 1 are left to the
// encounters of a land made by hand.
const ROWS = 67_108_864
const NOWHERE: Knot = {bed: 0, fall: 0, grove: 0, i: 0, j: 0, snow: 0, water: 0}
const COURT = Array.cartesian([-14, 0, 14], [-14, 0, 14])
const SHOULDERS = Array.cartesian([-5, 5], [-5, 5])
export const WORLD_SEED = 1655
export const PITCH = 0.8
export const FIELD = 40
// The authored Dev saddle. The hunter needs the whole pursuit, not just its start, on snow.
export const SADDLE = {i: 292, j: -98, y: 57}
export const DISTRICT = 4 * FIELD
// One fall at most in every such square.
export const SURVEY = 3 * FIELD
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

export function noise(x: number, z: number, scale: number, key: number) {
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

export type Site = Spot & {
	readonly at: SpawnPoint
	readonly key: number
	readonly kind: typeof SettlementName.Type
	readonly seed: number
}

export function fieldKey(i: number, j: number) {
	return (i + ROWS / 2) * ROWS + j + ROWS / 2 + 2
}
export function fieldAt(key: number) {
	const i = Math.floor((key - 2) / ROWS)
	return {i: i - ROWS / 2, j: key - 2 - i * ROWS - ROWS / 2}
}

const byMerit = Order.mapInput(Number.Order, (p: {readonly merit: number}) => -p.merit)
function surveySite(i: number, j: number, map: Watershed) {
	const seed: number = map.seed
	function read(x: number, z: number) {
		return map.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
	}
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
			if (larger(Math.abs(p.x), Math.abs(p.z)) < 70) return Option.none()
			if (
				!Array.every(COURT, by => {
					const here = read(p.x + by[0], p.z + by[1])
					return here.bed > here.water + 0.28 && p.y > here.water + 0.55 && Math.abs(here.bed - p.y) < 7
				})
			) {
				return Option.none()
			}
			return pipe(
				map.biome.settlements,
				Array.findFirst(one => roll < one.upTo && p.y > one.above),
				Option.map(
					one =>
						({
							at: {x: p.x, y: p.y, yaw: 0, z: p.z + 6},
							key: fieldKey(p.a, p.b),
							// In every third district a trial stands in its place.
							kind: (i + j + seed) % 3 === 0 ? 'shrine' : one.name,
							seed: roll,
							x: p.x,
							y: p.y,
							z: p.z
						}) satisfies Site
				)
			)
		}),
		Option.getOrUndefined
	)
}

export type Leg = Spot & {readonly dx: number; readonly dy: number; readonly dz: number; readonly length2: number}
function roadProfile(legs: readonly Leg[], x: number, z: number) {
	const best = {d: 100, y: 0}
	for (const leg of legs) {
		const a = x - leg.x
		const b = z - leg.z
		const t = clamp((a * leg.dx + b * leg.dz) / leg.length2)
		const d = (a - leg.dx * t) ** 2 + (b - leg.dz * t) ** 2
		if (d < best.d) {
			best.d = d
			best.y = leg.y + leg.dy * t
		}
	}
	return best
}
export function distanceToRoad(legs: readonly Leg[], x: number, z: number) {
	return Math.sqrt(roadProfile(legs, x, z).d)
}

const OPEN_PASS = {east: true, high: Infinity, low: -Infinity}
function linkPass(map: Watershed, site: Site, other: Site) {
	const legs = Array.empty<Leg>()
	function split(a: Spot, b: Spot, gates = OPEN_PASS) {
		const dx = b.x - a.x
		const dz = b.z - a.z
		const length = exactHypot(dx, dz)
		if (length <= 19.2) {
			legs[legs.length] = {dx, dy: b.y - a.y, dz, length2: length * length, x: a.x, y: a.y, z: a.z}
			return
		}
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
			const cost =
				12 * (Predicate.isUndefined(fall) ? 0 : larger(0, 20 - exactHypot(x - fall.x, z - fall.z))) +
				Math.abs(y - h) +
				12 * larger(0, point.water + 0.25 - y) +
				Math.abs(k - wander * 1.45) * 0.55
			if (cost < best.cost) {
				best.cost = cost
				best.x = x
				best.y = clamp(larger(y, point.water + 0.08), h - shoulder, h + shoulder)
				best.z = z
			}
		})
		split(a, best, gates)
		split(best, b, gates)
	}

	// Exit by the nearest gate, not necessarily the district border:
	// a diagonal pass must not double back through its own terrace.
	const dx = other.x - site.x
	const dz = other.z - site.z
	const east = Math.abs(dx) >= Math.abs(dz)
	const run = exactHypot(dx, dz) === 40 ? 14 : 19.2
	const u = east ? Math.sign(dx) * run : 0
	const v = east ? 0 : Math.sign(dz) * run
	const start = {x: site.x + u, y: site.y, z: site.z + v}
	const end = {x: other.x - u, y: other.y, z: other.z - v}
	if (Math.abs(site.y - other.y) > exactHypot(end.x - start.x, end.z - start.z) * 0.48) return legs
	split(site, start)
	const a = east ? start.x : start.z
	const b = east ? end.x : end.z
	split(start, end, {east, high: larger(a, b), low: smaller(a, b)})
	split(end, other)
	return legs
}

// What was found out about the squares of the country, the latest so many of them: friends far apart never take each
// other's room. Whoever comes back to one that was lost only waits for another survey.
export class Shelf<Found> {
	private readonly kept = MutableHashMap.empty<number, Found>()
	private last = Option.none<{readonly found: Found; readonly key: number}>()
	private readonly survey: (i: number, j: number) => Found
	private readonly size: number
	constructor(survey: (i: number, j: number) => Found, size = 2048) {
		this.survey = survey
		this.size = size
	}
	has(i: number, j: number) {
		return MutableHashMap.has(this.kept, fieldKey(i, j))
	}
	// Most ask again for the square they asked for last.
	of(i: number, j: number) {
		const key = fieldKey(i, j)
		const last = Option.getOrUndefined(this.last)
		if (last?.key === key) return last.found
		const found = this.kept.pipe(
			MutableHashMap.get(key),
			Option.getOrElse(() => this.add(key, this.survey(i, j)))
		)
		this.last = Option.some({found, key})
		return found
	}
	private add(key: number, found: Found) {
		if (MutableHashMap.size(this.kept) >= this.size) {
			pipe(
				MutableHashMap.keys(this.kept),
				Iterable.head,
				Option.map(oldest => MutableHashMap.remove(this.kept, oldest))
			)
		}
		MutableHashMap.set(this.kept, key, found)
		return found
	}
}

// Every square of that size within `r` of a place.
export function squares(at: Flat, r: number, size: number) {
	return Array.cartesian(
		Array.range(Math.floor((at.x - r) / size), Math.floor((at.x + r) / size)),
		Array.range(Math.floor((at.z - r) / size), Math.floor((at.z + r) / size))
	)
}

export const AXES = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1]
] as const

export class Watershed {
	readonly districts = new Shelf<ReturnType<typeof surveySite>>((i, j) => surveySite(i, j, this))
	// Each pass belongs to its western or northern end. Bend around steep
	// ribs, favouring dry saddles and the shallowest ford in a river valley.
	private readonly passes = new Shelf<readonly Leg[]>((i, j) => {
		const site = this.districts.of(i, j)
		if (Predicate.isUndefined(site)) return []
		return Array.flatMap(
			[this.districts.of(Number.increment(i), j), this.districts.of(i, Number.increment(j))],
			other => (Predicate.isUndefined(other) ? [] : linkPass(this, site, other))
		)
	})
	readonly roads = new Shelf<readonly Leg[]>((i, j) => {
		const x = i * FIELD + 20
		const z = j * FIELD + 20
		return pipe(
			squares({x, z}, DISTRICT, DISTRICT),
			Array.flatMap(at => this.passes.of(at[0], at[1])),
			Array.filter(leg => Math.abs(leg.x + leg.dx * 0.5 - x) < 36 && Math.abs(leg.z + leg.dz * 0.5 - z) < 36)
		)
	})
	raw(i: number, j: number) {
		return this.biome.land.sample(i, j, this.seed, {falls: this.gorge(i * PITCH, j * PITCH), shore: this.shore})
	}

	// A staggered watch line: diagonally adjacent fields are 56.6 m
	// apart. Pick a dry shelf before grading it; never dam a channel.
	readonly stations = new Shelf<Option.Option<Spot>>((i, j) => this.lookout(i, j))
	private isCourt(i: number, j: number) {
		return this.districts.of(Math.floor(i / 4), Math.floor(j / 4))?.key === fieldKey(i, j)
	}
	private gap(i: number, j: number) {
		// Only the intervening fields consult neighbours, so the survey
		// terminates even across cache eviction and negative coordinates.
		if ((i + j) % 2 === 0) return true
		return (
			Array.countBy(AXES, shift => {
				const a = i + shift[0]
				const b = j + shift[1]
				return !this.isCourt(a, b) && Option.isNone(this.stations.of(a, b))
			}) >= 2
		)
	}
	private lookout(i: number, j: number) {
		const x = i * FIELD + 20
		const z = j * FIELD + 20
		if (this.isCourt(i, j) || larger(Math.abs(x), Math.abs(z)) < 40 || !this.gap(i, j)) return Option.none()
		return Array.findFirst(Array.range(0, 20), k => {
			const radius = k < 5 ? 4 : 10
			const u = x + radius * Number.decrement(2 * scatter(i, j, this.seed + 1200 + k))
			const v = z + radius * Number.decrement(2 * scatter(i, j, this.seed + 1300 + k))
			const fall = this.gorgeAt(u, v)
			if (Predicate.isNotUndefined(fall) && exactHypot(u - fall.x, v - fall.z) < 19) return Option.none()
			const a = Math.floor(u / PITCH)
			const b = Math.floor(v / PITCH)
			const p = this.raw(a, b)
			if (p.bed < p.water + 0.55) return Option.none()
			return Array.every(SHOULDERS, by => {
				const q = this.raw(a + by[0], b + by[1])
				return Math.abs(p.bed - q.bed) < (k < 13 ? 3 : 8) && q.bed > q.water + 0.18 && p.bed > q.water + 0.42
			})
				? Option.some({x: u, y: p.bed, z: v})
				: Option.none()
		})
	}

	readonly seed: number
	private readonly shore: Shore
	private readonly reaches = new Shelf<Option.Option<Falls>>((i, j) => this.biome.land.falls(i, j, this.seed))
	private readonly samples = Array.allocate<Knot>(131_072)
	private readonly asked = {
		beside: NOWHERE,
		far: NOWHERE,
		near: NOWHERE,
		toBeside: 0.5,
		toFar: 0.5,
		toNear: 0.5,
		x: Infinity,
		z: Infinity
	}
	readonly biome: Biome
	constructor(seed: number, shore: Shore, biome: Biome) {
		this.biome = biome
		this.seed = seed
		this.shore = shore
	}
	gorgeAt(x: number, z: number) {
		return Option.getOrUndefined(this.gorge(x, z))
	}
	private gorge(x: number, z: number) {
		return this.reaches.of(Math.floor(x / SURVEY), Math.floor(z / SURVEY))
	}
	private gradeStation(x: number, z: number, node: Knot) {
		const station = Option.getOrUndefined(this.stations.of(Math.floor(x / FIELD), Math.floor(z / FIELD)))
		if (Predicate.isNotUndefined(station)) {
			const r = exactHypot(x - station.x, z - station.z)
			if (r < 9) {
				// Fade fill on the bank, not at a binary wet/dry boundary.
				// Cap the cut too: a lookout must not shear a mountain in half.
				const freeboard = larger(0, node.bed - node.water - 0.12)
				const lift = clamp(station.y - node.bed, -smaller(freeboard, 4), smaller(freeboard, 4))
				return node.bed + lift * (1 - smooth(r, 4.9, 9))
			}
		}
		return node.bed
	}
	private gradeSaddle(x: number, z: number, bed: number) {
		const dx = x - (SADDLE.i + 0.5) * FIELD
		const dz = z - (SADDLE.j + 0.5) * FIELD
		if (this.seed !== WORLD_SEED || dx * dx + dz * dz >= 38 * 38) return bed
		return lerp(SADDLE.y, bed, smooth(exactHypot(dx, dz), 26, 38))
	}

	// No location is a cache key by itself. A collision, eviction or a teleport
	// can only cost another evaluation, never return somebody else's terrain.
	node(i: number, j: number) {
		// No two within 200 m share a slot.
		const key = (i % 256) * 256 + (j % 256) + 65_536
		const known = this.samples[key]
		if (Predicate.isNotUndefined(known) && known.i === i && known.j === j) return known
		const fresh = this.raw(i, j)
		// Cut and fill the court on the shared lattice, never a floating
		// floor above the heightfield. Feather into the hill before the seam.
		const x = i * PITCH
		const z = j * PITCH
		// Grade the actual bed through the pass, leaving the plunge and
		// Lagoon shore alone. Shallow stone fords, never elevated decks.
		if (larger(Math.abs(x), Math.abs(z)) > 32 && fresh.fall === 0) {
			fresh.bed = this.gradeStation(x, z, fresh)
			const road = roadProfile(this.roads.of(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z)
			if (road.d < 25) {
				const height = larger(fresh.water - 0.06, road.y)
				fresh.bed = lerp(height, fresh.bed, smooth(Math.sqrt(road.d), 1.85, 5))
			}
		}
		const site = this.districts.of(Math.floor(x / DISTRICT), Math.floor(z / DISTRICT))
		if (Predicate.isNotUndefined(site)) {
			const radius = larger(Math.abs(x - site.x), Math.abs(z - site.z))
			if (radius < 20) fresh.bed = lerp(site.y, fresh.bed, smooth(radius, 14, 20))
		}
		fresh.bed = this.gradeSaddle(x, z, fresh.bed)
		this.samples[key] = fresh
		return fresh
	}
	// Dry, and level enough for a circle of that radius.
	clear(x: number, z: number, r: number) {
		const y = this.read(x, z, 'bed')
		return (
			y > this.read(x, z, 'water') + 0.2 &&
			Array.every(AXES, pair => {
				const xx = x + r * pair[0]
				const zz = z + r * pair[1]
				const h = this.read(xx, zz, 'bed')
				return Math.abs(h - y) < r * 0.32 && h > this.read(xx, zz, 'water') + 0.1
			})
		)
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
	// Who asks for the bed of a place asks for its water next: the three corners round it are looked for once.
	private find(x: number, z: number) {
		const u = x / PITCH
		const v = z / PITCH
		const i = Math.floor(u)
		const j = Math.floor(v)
		const a = u - i
		const b = v - j
		const r = Number.increment(i)
		const t = Number.increment(j)
		this.asked.x = x
		this.asked.z = z
		this.asked.near = this.node(i, j)
		this.asked.far = this.node(r, t)
		this.asked.beside = this.node(a > b ? r : i, a > b ? j : t)
		this.asked.toNear = 1 - larger(a, b)
		this.asked.toFar = smaller(a, b)
		this.asked.toBeside = Math.abs(a - b)
	}
	read(x: number, z: number, field: keyof Knot) {
		if (x !== this.asked.x || z !== this.asked.z) this.find(x, z)
		return (
			this.asked.near[field] * this.asked.toNear +
			this.asked.far[field] * this.asked.toFar +
			this.asked.beside[field] * this.asked.toBeside
		)
	}
}

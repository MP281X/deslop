// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Array, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import type {Falls, Knot, Shore} from './biome.ts'
import {biomeAt} from './biomes.ts'
import {cirque, hollow, hollows} from './blackcomb.ts'
import {Errand, finish} from './errand.ts'
import {exactHypot} from './exact.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Spot} from './math.ts'
import {fallsAt, sample} from './relief.ts'
import type {SettlementName} from './settlements.ts'
import {AXES, PITCH, REACH, FIELD, DISTRICT, REALM, scatter, survey, fieldKey} from './survey.ts'
import {gatesOf, outside, settle, shape} from './town.ts'
import type {Town} from './town.ts'
import {Vec} from './vector.ts'

// Knots four and nine metres from the middle of a shelf.
const AROUND = [
	[-5, -5],
	[-5, 5],
	[5, -5],
	[5, 5],
	[-11, 0],
	[11, 0],
	[0, -11],
	[0, 11]
] as const
// How deep the water runs over a road, and how far to either side of its middle the road lies that low.
const FORD = 0.09
const WADE = 4.5
// Metres at either end of a bridge that still lie on the bank.
const LANDING = 1.2
// Metres from the middle of a court to the edge of its paving.
const COURT = 12
const TRIALS = ['shrine', 'ascent', 'sanctuary'] as const
const NOWHERE: Knot = {bed: 0, fall: 0, grove: 0, i: 0, j: 0, snow: 0, water: 0}

export type Site = {
	readonly at: SpawnPoint
	readonly key: number
	readonly kind: typeof SettlementName.Type
	readonly seed: number
	readonly x: number
	readonly y: number
	readonly z: number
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
			if (
				larger(Math.abs(p.x), Math.abs(p.z)) < 70 ||
				map.reserved(p.x, p.z, 36) ||
				Math.abs(survey(p.x, p.z, seed).axis) < 16
			) {
				return Option.none()
			}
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
			return pipe(
				map.biomeAt(p.x, p.z).settlements,
				Array.findFirst(one => roll < one.upTo && p.y > one.above),
				Option.map(
					one =>
						({
							at: {x: p.x, y: p.y, yaw: 0, z: p.z + 6},
							key: fieldKey(p.a, p.b),
							// In every third district a trial stands in its place, never the same as in the next.
							kind: (i + j + seed) % 3 === 0 ? (TRIALS[((i % 3) + 3) % 3] ?? 'shrine') : one.name,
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

const byRough = Order.mapInput(Number.Order, (shelf: Spot & {readonly rough: number}) => shelf.rough)
export type Leg = Spot & {
	readonly dx: number
	readonly dy: number
	readonly dz: number
	readonly gate: boolean
	readonly length2: number
	// The metres of it that cross a river high up, on a bridge.
	readonly spans: Option.Option<{readonly from: number; readonly to: number}>
}
// How far the nearest way is and how high it runs there. Where two meet, one eases over into the other.
function roadProfile(legs: readonly Leg[], x: number, z: number) {
	const best = {d: 100, deck: 0, gate: false, spans: false, y: 0}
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
			best.deck = leg.y + leg.dy * t
			const along = t * Math.sqrt(leg.length2)
			best.spans = Option.exists(leg.spans, open => along > open.from && along < open.to)
		}
	}
	if (sum.all > 0) best.y = sum.y / sum.all
	return best
}
export function distanceToRoad(legs: readonly Leg[], x: number, z: number) {
	return Math.sqrt(roadProfile(legs, x, z).d)
}

// The same for whoever looks at the ground: nobody walks on it under a bridge.
export function distanceToTrail(legs: readonly Leg[], x: number, z: number) {
	const road = roadProfile(legs, x, z)
	return road.spans ? 10 : Math.sqrt(road.d)
}

function legOf(a: Spot, b: Spot) {
	const dx = b.x - a.x
	const dz = b.z - a.z
	return {
		dx,
		dy: b.y - a.y,
		dz,
		gate: false,
		length2: dx * dx + dz * dz,
		spans: Option.none(),
		x: a.x,
		y: a.y,
		z: a.z
	} satisfies Leg
}

// Which stretches of a way stand high over a river: they are carried by bridges, from bank to bank.
function bridged(map: Watershed, legs: readonly Leg[]) {
	// The first and the last lie in a court or at a gate.
	const high = Array.map(
		legs,
		(leg, k) =>
			k > 0 &&
			k < Number.decrement(legs.length) &&
			Array.some([0, 0.2, 0.4, 0.6, 0.8, 1], t => {
				const x = leg.x + leg.dx * t
				const z = leg.z + leg.dz * t
				return (
					Math.abs(survey(x, z, map.seed).axis) < 3.5 &&
					leg.y + leg.dy * t > map.raw(Math.floor(x / PITCH), Math.floor(z / PITCH)).water + 1.2
				)
			})
	)
	// Beyond its end where the next one goes on over the water.
	function rest(k: number) {
		return high[k] === true ? -2 : LANDING
	}
	return Array.map(legs, (leg, k) =>
		high[k] === true
			? {
					...leg,
					spans: Option.some({from: rest(Number.decrement(k)), to: Math.sqrt(leg.length2) - rest(Number.increment(k))})
				}
			: leg
	)
}

// The bends of a way between two points: every stretch gives way sideways to where the land lies best.
const OPEN_PASS = {east: true, high: Infinity, low: -Infinity}
function wind(map: Watershed, a: Spot, b: Spot, gates = OPEN_PASS): readonly Leg[] {
	const dx = b.x - a.x
	const dz = b.z - a.z
	const length = exactHypot(dx, dz)
	if (length <= 19.2) {
		return pipe(
			[0, 0.2, 0.4, 0.6, 0.8],
			Array.findFirst(t => {
				const from = survey(a.x + dx * t, a.z + dz * t, map.seed).axis
				const to = survey(a.x + dx * (t + 0.2), a.z + dz * (t + 0.2), map.seed).axis
				return from * to < 0 ? Option.some(t + (0.2 * from) / (from - to)) : Option.none()
			}),
			Option.match({
				onNone: () => [legOf(a, b)],
				// Where it meets a river it comes down to the water on both sides. Too high for that, it takes a bridge.
				onSome: middle => {
					const water = map.raw(Math.floor((a.x + dx * middle) / PITCH), Math.floor((a.z + dz * middle) / PITCH)).water
					function shore(bank: Spot, t: number, room: number) {
						const fall = 0.46 * length * room
						return {x: a.x + dx * t, y: clamp(water - FORD, bank.y - fall, bank.y + fall), z: a.z + dz * t}
					}
					const first = larger(0.04, middle - WADE / length)
					const last = smaller(0.96, middle + WADE / length)
					const near = shore(a, first, first)
					const far = shore(b, last, 1 - last)
					if (larger(near.y, far.y) > water + 0.3) return [legOf(a, b)]
					return [legOf(a, near), legOf(near, far), legOf(far, b)]
				}
			})
		)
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

// Out of a court: over its floor, then off it. No bridge begins before its edge.
function leaves(site: Spot, start: Spot) {
	const t = COURT / exactHypot(start.x - site.x, start.z - site.z)
	const edge = {x: lerp(site.x, start.x, t), y: lerp(site.y, start.y, t), z: lerp(site.z, start.z, t)}
	return [legOf(site, edge), legOf(edge, start)]
}
function headOf(leg: Leg) {
	return {x: leg.x + leg.dx, y: leg.y + leg.dy, z: leg.z + leg.dz} satisfies Spot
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
	return bridged(map, [
		...leaves(site, start),
		...wind(map, start, end, {east, high: larger(a, b), low: smaller(a, b)}),
		...Array.reverse(Array.map(leaves(other, end), leg => legOf(headOf(leg), leg)))
	])
}

type Exit = {readonly gate: ReturnType<typeof gatesOf>[number]; readonly site: Site}
// From a gate into the court of a site through the middle of its nearest side, unless a river stands too high on the way.
function approach(map: Watershed, way: Exit) {
	const free = {x: way.gate.at.x + way.gate.out.x * 15, y: way.gate.at.y, z: way.gate.at.z + way.gate.out.z * 15}
	const dx = free.x - way.site.x
	const dz = free.z - way.site.z
	const east = Math.abs(dx) >= Math.abs(dz)
	const court = {
		x: way.site.x + (east ? Math.sign(dx) * 19.2 : 0),
		y: way.site.y,
		z: way.site.z + (east ? 0 : Math.sign(dz) * 19.2)
	}
	const legs = Array.map(
		bridged(map, [
			legOf(way.gate.at, free),
			...wind(map, free, court),
			...Array.reverse(Array.map(leaves(way.site, court), leg => legOf(headOf(leg), leg)))
		]),
		leg => ({...leg, gate: true})
	)
	return Array.every(
		legs,
		leg =>
			Math.abs(survey(leg.x, leg.z, map.seed).axis) > 9 ||
			map.raw(Math.floor(leg.x / PITCH), Math.floor(leg.z / PITCH)).water < leg.y + 0.6
	)
		? Option.some({gate: way.gate, legs, site: way.site})
		: Option.none()
}

// The first of them that leads anywhere.
function* opened(map: Watershed, ways: readonly Exit[]) {
	for (const way of ways) {
		const found = approach(map, way)
		yield
		if (Option.isSome(found)) return found
	}
	return Option.none()
}

// The ways out of one settlement: from the ends of its lowest streets to the nearest sites on the roads.
const byCost = Order.mapInput(Number.Order, (one: {readonly cost: number}) => one.cost)
type Home = {readonly i: number; readonly j: number; readonly town: Town}
function* leave(map: Watershed, home: Home, wards: Town['places'][number]) {
	for (const k of Array.range(0, 15)) {
		map.district(4 * home.i + (k % 4), 4 * home.j + Math.floor(k / 4))
		yield
	}
	const ways = pipe(
		Array.range(0, 15),
		Array.map(k => map.district(4 * home.i + (k % 4), 4 * home.j + Math.floor(k / 4))),
		Array.filter(Predicate.isNotUndefined),
		sites =>
			Array.cartesianWith(gatesOf(home.town, wards), sites, (gate, site) => {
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
			}),
		Array.filter(way => way.cost < Infinity),
		Array.sort(byCost)
	)
	const first = yield* opened(map, ways)
	return pipe(
		[
			first,
			yield* opened(
				map,
				Array.filter(
					ways,
					way => wards.length > 2 && Option.exists(first, one => way.gate !== one.gate && way.site !== one.site)
				)
			)
		],
		Array.getSomes,
		Array.flatMap(Struct.get('legs'))
	)
}

// Each pass belongs to its western or northern end. Bend around steep
// ribs, favouring dry saddles and the shallowest ford in a river valley.
// The whole numbers so near to one.
function about(value: number, reach: number) {
	return Array.range(Math.floor(value - reach), Math.floor(value + reach))
}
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
	private readonly exits: {readonly i: number; readonly j: number; readonly legs: readonly Errand<readonly Leg[]>[]}[] =
		[]
	// The ways out of the towns of a realm.
	private out(i: number, j: number) {
		const key = ((i * 11 + j) % 128) + 128
		const known = this.exits[key]
		if (known?.i === i && known.j === j) return known.legs
		const legs = pipe(
			Option.fromUndefinedOr(this.map.townAt((i + 0.5) * REALM, (j + 0.5) * REALM)),
			Option.toArray,
			Array.flatMap(town => Array.map(town.places, wards => new Errand(leave(this.map, {i, j, town}, wards))))
		)
		this.exits[key] = {i, j, legs}
		return legs
	}
	field(i: number, j: number) {
		const key = ((i * 43 + j) % 2048) + 2048
		const section = this.sections[key]
		if (section?.i === i && section.j === j) return section.legs
		const legs = Array.filter(
			[
				...Array.flatMap(about(i / 4, 1), u => Array.flatMap(about(j / 4, 1), v => this.from(u, v))),
				...Array.flatMap(about(i / 16, 1 / 16), u =>
					Array.flatMap(about(j / 16, 1 / 16), v => Array.flatMap(this.out(u, v), Struct.get('value')))
				)
			],
			leg =>
				Math.abs(leg.x + leg.dx * 0.5 - i * FIELD - 20) < 36 && Math.abs(leg.z + leg.dz * 0.5 - j * FIELD - 20) < 36
		)
		this.sections[key] = {i, j, legs}
		return legs
	}
	private *all(u: number, v: number) {
		for (const work of this.out(u, v)) yield* finish(work)
	}
	// The same a piece at a time: the realms its ways may wind through, the courts they join, then each of them.
	*lay(i: number, j: number) {
		const known = this.sections[((i * 43 + j) % 2048) + 2048]
		if (known?.i === i && known.j === j) return
		for (const u of about(i / 16, 0.5)) {
			for (const v of about(j / 16, 0.5)) yield* finish(this.map.realm((u + 0.5) * REALM, (v + 0.5) * REALM))
		}
		for (const u of Array.range(Number.decrement(Math.floor(i / 4)), Math.floor(i / 4) + 2)) {
			for (const v of Array.range(Number.decrement(Math.floor(j / 4)), Math.floor(j / 4) + 2)) {
				this.map.district(u, v)
				yield
			}
		}
		for (const u of about(i / 4, 1)) {
			for (const v of about(j / 4, 1)) {
				this.from(u, v)
				yield
			}
		}
		for (const u of about(i / 16, 1 / 16)) {
			for (const v of about(j / 16, 1 / 16)) yield* this.all(u, v)
		}
		this.field(i, j)
	}
}

// Metres to the nearest border of a district in one direction.
function inset(value: number) {
	const within = value - Math.floor(value / DISTRICT) * DISTRICT
	return smaller(within, DISTRICT - within)
}

export class Watershed {
	readonly roads = new Roads(this)
	private readonly districts: {readonly i: number; readonly j: number; readonly site: ReturnType<typeof surveySite>}[] =
		[]
	district(i: number, j: number) {
		const key = ((i * 37 + j) % 512) + 512
		const known = this.districts[key]
		if (known?.i === i && known.j === j) return known.site
		const site = surveySite(i, j, this)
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
		return sample(i, j, this.seed, {falls: this.gorge(i * PITCH, j * PITCH), shore: this.shore})
	}

	// A staggered watch line: diagonally adjacent fields are 56.6 m
	// apart. Pick a dry shelf before grading it; never dam a channel.
	private readonly stations: {readonly at: Option.Option<Spot>; readonly i: number; readonly j: number}[] = []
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
	// One spot of a field that might carry a place, and how far the ground falls or rises about it.
	private shelf(i: number, j: number, k: number) {
		const radius = k < 5 ? 4 : 8
		const x = i * FIELD + 20 + radius * Number.decrement(2 * scatter(i, j, this.seed + 1200 + k))
		const z = j * FIELD + 20 + radius * Number.decrement(2 * scatter(i, j, this.seed + 1300 + k))
		const fall = this.gorgeAt(x, z)
		if (Predicate.isNotUndefined(fall) && exactHypot(x - fall.x, z - fall.z) < 19) return Option.none()
		const a = Math.floor(x / PITCH)
		const b = Math.floor(z / PITCH)
		const y: number = this.raw(a, b).bed
		const around = Array.map(AROUND, way => this.raw(a + way[0], b + way[1]))
		if (!Array.every(around, one => one.bed > one.water + 0.18 && y > one.water + 0.55)) return Option.none()
		const rough = Array.reduce(around, 0, (most, one) => larger(most, Math.abs(one.bed - y)))
		// What a bank of five metres can level out without a wall that stops a walker.
		return rough < 5 ? Option.some({rough, x, y, z}) : Option.none()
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
				? Option.none<Spot>()
				: pipe(
						Array.range(0, 20),
						Array.flatMap(k => Option.toArray(this.shelf(i, j, k))),
						Option.liftPredicate(Array.isArrayNonEmpty),
						Option.map(list => Array.min(list, byRough))
					)
		this.stations[key] = {at, i, j}
		return Option.getOrUndefined(at)
	}

	readonly seed: number
	private readonly shore: Shore
	private readonly reaches: {readonly i: number; readonly j: number; readonly site: Option.Option<Falls>}[] = []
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
	constructor(seed: number, shore: Shore) {
		this.seed = seed
		this.shore = shore
	}
	biomeAt(x: number, z: number) {
		return biomeAt(x, z, this.seed)
	}
	gorgeAt(x: number, z: number) {
		return Option.getOrUndefined(this.gorge(x, z))
	}
	private gorge(x: number, z: number) {
		const a = Math.floor(x / REACH)
		const b = Math.floor(z / REACH)
		const slot = ((Math.imul(a, 37) + b) % 1024) + 1024
		const saved = this.reaches[slot]
		const reach = saved?.i === a && saved.j === b ? saved : {i: a, j: b, site: fallsAt(a, b, this.seed)}
		this.reaches[slot] = reach
		return reach.site
	}
	private gradeStation(x: number, z: number, node: Knot) {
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
		// The bowl first: a road along its rim is graded into it.
		const bowl = Option.getOrUndefined(this.cirqueAt(x, z))
		if (Predicate.isNotUndefined(bowl)) {
			const cut = hollow(bowl, {x, z}, fresh, this.seed)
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
		// A road stays out of a gorge; on limestone it is graded over the step of the river.
		const isGorge = fresh.fall > 0 && Predicate.isNotUndefined(this.gorgeAt(x, z))
		if (larger(Math.abs(x), Math.abs(z)) > 32 && !isGorge && open > 0) {
			if (open === 1) fresh.bed = this.gradeStation(x, z, fresh)
			this.pave(x, z, away, fresh)
		}
		this.court(x, z, fresh)
		this.samples[key] = fresh
		return fresh
	}
	// Lays the road, `away` metres from the nearest town.
	private pave(x: number, z: number, away: number, out: Knot) {
		const road = roadProfile(this.roads.field(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z)
		if (road.d >= 100) return
		const knot = out
		if (road.spans) {
			// Only what would stand in the deck is taken away.
			knot.bed = lerp(smaller(knot.bed, road.deck - 0.4), knot.bed, smooth(Math.sqrt(road.d), 3, 7))
			return
		}
		// A road passes a town at a distance, unless it leads into it.
		const kept = road.gate ? smooth(away, 0.4, 2) : smooth(away, 2, 9)
		// The way comes down to the river and wades it: never a dam. Away from it a shelf is climbed in a cutting.
		const river = Math.abs(survey(x, z, this.seed).axis)
		const height = lerp(larger(knot.water - FORD, road.y), road.y, smooth(river, 6, 15))
		const bank = clamp(3.4 + 0.9 * Math.abs(height - knot.bed), 5, 10)
		knot.bed = lerp(height, knot.bed, 1 - kept * (1 - smooth(Math.sqrt(road.d), 1.85, bank)))
		if (river > 9) knot.water = smaller(knot.water, Number.decrement(knot.bed))
	}
	// Levels the ground a settlement stands on.
	private court(x: number, z: number, out: Knot) {
		const site = this.district(Math.floor(x / DISTRICT), Math.floor(z / DISTRICT))
		if (Predicate.isUndefined(site)) return
		const radius = larger(Math.abs(x - site.x), Math.abs(z - site.z))
		if (radius >= 30) return
		const knot = out
		// A high bank runs out further, but never over the border of the district.
		const border = smaller(inset(x), inset(z))
		const run = smaller(smaller(10, border), larger(0, Math.abs(knot.bed - site.y) - 3) * 2.5)
		// A river beside the court keeps its bed.
		const dry = radius > 14 ? smooth(Math.abs(survey(x, z, this.seed).axis), 4, 8) : 1
		// Nor is its bank ever thrown up over a road that comes by.
		const legs = this.roads.field(Math.floor(x / FIELD), Math.floor(z / FIELD))
		const road = radius > 14 ? 1 - smooth(distanceToTrail(legs, x, z), 1.85, 5) : 0
		knot.bed = lerp(site.y, knot.bed, larger(larger(1 - dry, road), smooth(radius, 14, 20 + run)))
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

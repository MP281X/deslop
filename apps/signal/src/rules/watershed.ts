// One lattice, in metres. The renderer decimates it only beyond reach of the actors.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Array, Number, Option, Order, Predicate, Schema, String, Struct, pipe} from 'effect'

import type {Falls, Knot, Shore} from './biome.ts'
import {biomeAt} from './biomes.ts'
import {cirque, hollow, hollows} from './blackcomb.ts'
import {Errand, finish} from './errand.ts'
import {exactHypot} from './exact.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Flat, Spot} from './math.ts'
import {fallsAt, sample} from './relief.ts'
import type {SettlementName} from './settlements.ts'
import {Shelf, squares} from './shelf.ts'
import {AXES, PITCH, STRETCH, FIELD, DISTRICT, REALM, scatter, survey, fieldAt, fieldKey} from './survey.ts'
import {gatesOf, outside, settle, shape} from './town.ts'
import type {Town} from './town.ts'
import {Vec} from './vector.ts'
import {WardOptions} from './ward.ts'

// One character per field: absent station or the chosen shelf out of 21.
const SHELVES = '-ABCDEFGHIJKLMNOPQRSTU'
const NOWHERE: Knot = {bed: 0, fall: 0, grove: 0, i: 0, j: 0, snow: 0, water: 0}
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
const LANDING = 3
// Metres from the middle of a court to the edge of its paving.
const COURT = 15.8
const TRIALS = ['shrine', 'ascent', 'sanctuary'] as const
const COARSE = 4
const DISTRICT_CELLS = DISTRICT / PITCH
const RIM = [...AXES, [1, 1], [-1, -1]] as const
// The corners, the edges and the middle of a court.
const PEGS = Array.cartesian([-14, 0, 14], [-14, 0, 14])

export type Plans = typeof Plans.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Vite embeds this same plain record in the browser bundle.
export const Plans = Schema.Struct({
	courts: Schema.Array(Schema.String),
	drains: Schema.Array(Schema.String),
	exits: Schema.Record(Schema.String, Schema.Array(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])))),
	towns: Schema.Record(Schema.String, Schema.Array(Schema.Array(WardOptions))),
	watches: Schema.Array(Schema.String)
})
export const EMPTY_PLANS: Plans = {courts: [], drains: [], exits: {}, towns: {}, watches: []}
function choices(radius: number, pick: (i: number, j: number) => number) {
	const span = Array.range(-radius, Number.decrement(radius))
	return Array.map(span, i =>
		pipe(
			span,
			Array.map(j => SHELVES[Number.increment(pick(i, j))] ?? '-'),
			Array.join('')
		)
	)
}
// A district has at most one court, in one of sixteen fields. Keep its
// address, not the height, settlement, roads or any of their geometry.
export function courtsOf(map: Watershed, radius: number) {
	return choices(radius, (i, j) => {
		const site = map.districts.of(i, j)
		if (Predicate.isUndefined(site)) return -1
		const at = fieldAt(site.key)
		return at.i - 4 * i + 4 * (at.j - 4 * j)
	})
}
function courtAt(map: Watershed, i: number, j: number) {
	const radius = map.plans.courts.length / 2
	return map.plans.courts[i + radius]?.[j + radius]
}
export function watchesOf(map: Watershed, radius: number) {
	return choices(radius, (i, j) => Option.getOrUndefined(map.stations.of(i, j))?.k ?? -1)
}
export type Site = Spot & {
	readonly at: SpawnPoint
	readonly key: number
	readonly kind: typeof SettlementName.Type
	readonly seed: number
}

const byMerit = Order.mapInput(Number.Order, (p: {readonly merit: number}) => -p.merit)
function surveySite(i: number, j: number, map: Watershed) {
	const seed: number = map.seed
	function read(x: number, z: number) {
		return map.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
	}
	const roll = scatter(i, j, seed + 43)
	const court = courtAt(map, i, j)
	if (court === '-') return undefined
	return pipe(
		Predicate.isUndefined(court)
			? Array.range(0, 15)
			: [Number.decrement(Option.getOrUndefined(String.indexOf(SHELVES, court)) ?? 0)],
		Array.map(k => {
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
				Predicate.isUndefined(court) &&
				(larger(Math.abs(p.x), Math.abs(p.z)) < 70 ||
					map.reserved(p.x, p.z, 36) ||
					Math.abs(survey(p.x, p.z, seed).axis) < 16)
			) {
				return Option.none()
			}
			if (
				Predicate.isUndefined(court) &&
				!Array.every(PEGS, by => {
					const here = read(p.x + by[0], p.z + by[1])
					return here.bed > here.water + 0.28 && p.y > here.water + 0.55 && Math.abs(here.bed - p.y) < 7
				})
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

export type Leg = Spot & {
	readonly dx: number
	readonly dy: number
	readonly dz: number
	readonly gate: boolean
	readonly length2: number
	// The metres of it that cross a river high up, on a bridge.
	readonly spans: Option.Option<{readonly from: number; readonly to: number}>
	readonly start: number
}
export type Shoulder = Spot & {readonly hand: number; readonly leg: Leg; readonly t: number}
// How far the nearest way is and how high it runs there. Where two meet, one eases over into the other.
export function trailAt(legs: readonly Leg[], x: number, z: number) {
	const best = {across: 0, along: 0, d: 100, deck: 0, gate: false, sideX: 0, sideZ: 0, spans: false, y: 0}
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
			const length = Math.sqrt(leg.length2)
			const along = t * length
			best.sideX = a - leg.dx * t
			best.sideZ = b - leg.dz * t
			best.along = leg.start + along
			best.across = (b * leg.dx - a * leg.dz) / length
			best.spans = Option.exists(leg.spans, open => along > open.from && along < open.to)
		}
	}
	if (sum.all > 0) best.y = sum.y / sum.all
	return best
}
export function distanceToRoad(legs: readonly Leg[], x: number, z: number) {
	return Math.sqrt(trailAt(legs, x, z).d)
}

// The same for whoever looks at the ground: nobody walks on it under a bridge.
export function distanceToTrail(legs: readonly Leg[], x: number, z: number) {
	const road = trailAt(legs, x, z)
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
		start: 0,
		x: a.x,
		y: a.y,
		z: a.z
	} satisfies Leg
}

// Which stretches of a way stand high over a river or a hollow: they are carried by bridges, from bank to bank.
function stationed(legs: readonly Leg[]) {
	const run = {length: 0}
	return Array.map(legs, leg => {
		const start = run.length
		run.length += Math.sqrt(leg.length2)
		return {...leg, start}
	})
}

function partWay(leg: Leg, t: number) {
	return {x: leg.x + leg.dx * t, y: leg.y + leg.dy * t, z: leg.z + leg.dz * t}
}

function bridged(map: Watershed, legs: readonly Leg[]) {
	// Short landing stones stay on the bank.
	const high = Array.map(
		legs,
		leg =>
			leg.length2 > 36 &&
			Array.some([0, 0.2, 0.4, 0.6, 0.8, 1], t => {
				const at = partWay(leg, t)
				const under = map.raw(Math.floor(at.x / PITCH), Math.floor(at.z / PITCH))
				return at.y > under.bed + 4 || (Math.abs(survey(at.x, at.z, map.seed).axis) < 3.5 && at.y > under.water + 1.2)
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
			30 * point.fall +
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

// The clear aisle of every court runs north–south. Arrivals from the side
// turn round the end of the buildings. A trial ends the walk at its threshold.
function leaves(site: Site, start: Spot) {
	const side = Math.sign(start.x - site.x)
	const flank = site.seed < 0.5 ? 1 : -1
	const end = side === 0 ? Math.sign(start.z - site.z) : flank
	const gate = {...site, z: site.z + end * COURT}
	const inner = Array.some(TRIALS, kind => kind === site.kind) ? {...site, z: site.z + end * 9} : site
	if (side === 0) return [legOf(inner, start)]
	const corner = {...gate, x: site.x + side * COURT}
	const apron = {...start, x: corner.x}
	return [legOf(inner, gate), legOf(gate, corner), legOf(corner, apron), legOf(apron, start)]
}
function headOf(leg: Leg) {
	return {x: leg.x + leg.dx, y: leg.y + leg.dy, z: leg.z + leg.dz} satisfies Spot
}

// Reject a chord through a ward even when its midpoint lies outside.
// On a blocked pass try either flank, nearest first, with the same grade
// search on each half. The gates have their own final fifteen metres.
function clearOfTown(map: Watershed, leg: Leg) {
	return Array.every([0, 0.25, 0.5, 0.75, 1], t => !map.settled(leg.x + leg.dx * t, leg.z + leg.dz * t, 9))
}
function passBetween(map: Watershed, start: Spot, end: Spot, options: {readonly east: boolean}) {
	const east: boolean = options.east
	const a = east ? start.x : start.z
	const b = east ? end.x : end.z
	const gates = {east, high: larger(a, b), low: smaller(a, b)}
	const direct = wind(map, start, end, gates)
	if (Array.every(direct, leg => clearOfTown(map, leg))) return direct
	return pipe(
		Array.range(1, 12),
		Array.findFirst(k => {
			const shift = Math.ceil(k / 2) * 18 * (k % 2 === 0 ? -1 : 1)
			const mid = {
				x: (start.x + end.x) / 2 + (east ? 0 : shift),
				y: (start.y + end.y) / 2,
				z: (start.z + end.z) / 2 + (east ? shift : 0)
			}
			if (map.reserved(mid.x, mid.z, 12)) return Option.none()
			return Option.liftPredicate([...wind(map, start, mid, gates), ...wind(map, mid, end, gates)], legs =>
				Array.every(legs, leg => clearOfTown(map, leg))
			)
		}),
		Option.getOrElse(() => Array.empty<Leg>())
	)
}

// Exit by the nearest gate, not necessarily the district border:
// a diagonal pass must not double back through its own terrace.
function linkPass(map: Watershed, site: Site, other: Site) {
	const dx = other.x - site.x
	const dz = other.z - site.z
	const east = Math.abs(dx) >= Math.abs(dz)
	const adjacent = exactHypot(dx, dz) === FIELD
	const run = adjacent ? 16.8 : 18
	const u = east ? Math.sign(dx) * run : 0
	const v = east ? 0 : Math.sign(dz) * run
	const start = {x: site.x + u, y: site.y, z: site.z + v}
	const end = {x: other.x - u, y: other.y, z: other.z - v}
	function connect(from: Spot, to: Spot, trail: readonly Leg[]) {
		if (Array.isReadonlyArrayEmpty(trail)) return []
		return stationed([
			...leaves(site, from),
			...bridged(map, trail),
			...Array.reverse(Array.map(leaves(other, to), leg => legOf(headOf(leg), leg)))
		])
	}
	const rise = Math.abs(site.y - other.y)
	if (rise <= exactHypot(end.x - start.x, end.z - start.z) * 0.48) {
		return connect(start, end, passBetween(map, start, end, {east}))
	}
	// Two neighbouring terraces can leave only six metres for the whole climb.
	// Use the full length of their common flank instead of losing a trial's path.
	if (!adjacent || rise > FIELD * 0.48) return []
	const trial = Option.getOrUndefined(
		Array.findFirst([site, other], at => Array.some(TRIALS, kind => at.kind === kind))
	)
	if (Predicate.isUndefined(trial)) return []
	// Only reclaim a sole approach. A second climb can cut across a pass
	// already serving the same trial, at a different height.
	const i = Math.floor(trial.x / DISTRICT)
	const j = Math.floor(trial.z / DISTRICT)
	if (Array.countBy(AXES, axis => Predicate.isNotUndefined(map.districts.of(i + axis[0], j + axis[1]))) > 1) return []
	const clear = pipe(
		[-1, 1],
		Array.map(hand => {
			const x = east ? 0 : (hand * FIELD) / 2
			const z = east ? (hand * FIELD) / 2 : 0
			return legOf({...site, x: site.x + x, z: site.z + z}, {...other, x: other.x + x, z: other.z + z})
		}),
		Array.filter(leg => clearOfTown(map, leg))
	)
	if (!Array.isArrayNonEmpty(clear)) return []
	const flank = Array.min(
		clear,
		Order.mapInput(Number.Order, (leg: Leg) => {
			const bank = map.raw(Math.floor((leg.x + leg.dx / 2) / PITCH), Math.floor((leg.z + leg.dz / 2) / PITCH))
			return Math.abs(bank.bed - (site.y + other.y) / 2)
		})
	)
	return connect(flank, headOf(flank), [flank])
}

type Exit = {
	readonly choice: readonly [number, number]
	readonly gate: ReturnType<typeof gatesOf>[number]
	readonly site: Site
}
type Route = Exit & {readonly legs: readonly Leg[]}
// No road climbs more than a town's stairs do.
const STEEPEST = 0.55
// From a gate into the court of a site through the middle of its nearest side, unless a river stands too high on the way
// or another road is in it.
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
	return Array.map(
		stationed([
			legOf(way.gate.at, free),
			...bridged(map, wind(map, free, court)),
			...Array.reverse(Array.map(leaves(way.site, court), leg => legOf(headOf(leg), leg)))
		]),
		leg => ({...leg, gate: true})
	)
}
function chosen(map: Watershed, way: Exit) {
	const legs = approach(map, way)
	return Array.every(
		legs,
		leg =>
			Array.every([0, 0.25, 0.5, 0.75, 1], t => {
				const at = partWay(leg, t)
				// Houses stand around the court of every other place.
				const other = map.districts.of(Math.floor(at.x / DISTRICT), Math.floor(at.z / DISTRICT))
				return (
					map.raw(Math.floor(at.x / PITCH), Math.floor(at.z / PITCH)).water < at.y + 0.25 &&
					(Predicate.isUndefined(other) ||
						other.key === way.site.key ||
						exactHypot(other.x - at.x, other.z - at.z) >= 24)
				)
			}) &&
			(leg === legs[0] || clearOfTown(map, leg)) &&
			Math.abs(leg.dy) <= STEEPEST * Math.sqrt(leg.length2) &&
			!map.isCrossed(leg)
	)
		? Option.some({...way, legs})
		: Option.none()
}

// The first of them that leads anywhere.
function* opened(map: Watershed, ways: readonly Exit[]) {
	for (const way of ways) {
		const found = chosen(map, way)
		yield
		if (Option.isSome(found)) return found
	}
	return Option.none()
}

const byCost = Order.mapInput(Number.Order, (one: {readonly cost: number}) => one.cost)
type Home = {readonly i: number; readonly j: number; readonly town: Town}
// Metres to the nearest border of a district in one direction.
function inset(value: number) {
	const within = value - Math.floor(value / DISTRICT) * DISTRICT
	return smaller(within, DISTRICT - within)
}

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
	private readonly realms = new Shelf<ReturnType<Watershed['settling']>>((i, j) => this.settling(i, j), 128)
	// The ways out of the towns of a realm.
	private readonly exits = new Shelf<readonly Errand<readonly Route[]>[]>(
		(i, j) =>
			pipe(
				Option.fromUndefinedOr(this.townAt((i + 0.5) * REALM, (j + 0.5) * REALM)),
				Option.toArray,
				Array.flatMap(town => Array.map(town.places, (wards, k) => new Errand(this.leave({i, j, town}, wards, k))))
			),
		128
	)
	readonly roads = new Shelf<readonly Leg[]>((i, j) => {
		const x = i * FIELD + 20
		const z = j * FIELD + 20
		return Array.filter(
			[
				...Array.flatMap(squares({x, z}, DISTRICT, DISTRICT), at => this.passes.of(at[0], at[1])),
				...Array.flatMap(squares({x, z}, FIELD, REALM), at =>
					Array.flatMap(this.exits.of(at[0], at[1]), work => Array.flatMap(work.value, Struct.get('legs')))
				)
			],
			leg =>
				Math.abs(leg.x + leg.dx * 0.5 - x) < 30 + Math.abs(leg.dx) * 0.5 &&
				Math.abs(leg.z + leg.dz * 0.5 - z) < 30 + Math.abs(leg.dz) * 0.5
		)
	})
	// One shoulder owns the near silhouette; the other opens to the valley.
	// Keep the work inside this field. Do not query graded ground here:
	// this is itself part of the grade, shared by the road and its buildings.
	readonly shoulders = new Shelf<Option.Option<Shoulder>>((i, j) => {
		const cx = (i + 0.5) * FIELD
		const cz = (j + 0.5) * FIELD
		if (this.isCourt(i, j) || this.reserved(cx, cz, 12)) return Option.none()
		const roads = this.roads.of(i, j)
		const best = {at: Option.none<Shoulder>(), cost: Infinity}
		Array.forEach(roads, leg => {
			if (Option.isSome(leg.spans) || leg.length2 < 25) return
			const length = Math.sqrt(leg.length2)
			const index = Math.floor((leg.start + 0.5 * length) / FIELD)
			const t = clamp(((index + 0.5) * FIELD - leg.start) / length, 0.15, 0.85)
			const side = index % 2 === 0 ? -1 : 1
			Array.forEach([-1, 1], hand => {
				const x = leg.x + t * leg.dx + (hand * leg.dz * 5.6) / length
				const z = leg.z + t * leg.dz - (hand * leg.dx * 5.6) / length
				const off = larger(Math.abs(x - cx), Math.abs(z - cz))
				if (off > 13.5 || distanceToRoad(roads, x, z) < 4.8) return
				const bank = this.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
				const level = leg.y + t * leg.dy
				const rise = bank.bed - level
				if (bank.water > level - 0.35 || bank.fall > 0 || rise < -2 || rise > 3) return
				const cost =
					off * 0.14 +
					Math.abs(rise - 0.45) +
					Math.abs((index + 0.5) * FIELD - leg.start - t * length) * 0.16 +
					(hand === side ? 0 : 1.6)
				if (cost < best.cost) {
					best.cost = cost
					best.at = Option.some({hand, leg, t, x, y: level + clamp(rise, -0.2, 0.65), z})
				}
			})
		})
		return best.at
	})
	// Whether a way out of a town would run into a pass high above it or deep below.
	isCrossed(leg: Leg) {
		const at = {x: leg.x + leg.dx * 0.5, z: leg.z + leg.dz * 0.5}
		const passes = Array.flatMap(squares(at, DISTRICT, DISTRICT), one => this.passes.of(one[0], one[1]))
		return Array.some([0, 0.25, 0.5, 0.75], t => {
			const road = trailAt(passes, leg.x + leg.dx * t, leg.z + leg.dz * t)
			return road.d < 25 && (road.spans || Option.isSome(leg.spans) || Math.abs(road.deck - leg.y - leg.dy * t) > 3)
		})
	}
	private *leaving(i: number, j: number) {
		for (const work of this.exits.of(i, j)) yield* finish(work)
	}
	// A gate and a district per accepted exit. No sampled heights, paths or mesh data.
	exitsOf(i: number, j: number) {
		return Array.map(this.exits.of(i, j), work => Array.map(work.value, Struct.get('choice')))
	}
	// The ways out of one settlement: from the ends of its lowest streets to the nearest sites on the roads.
	private *leave(home: Home, wards: Town['places'][number], index: number) {
		const gates = Array.map(gatesOf(home.town, wards), (gate, k) => ({...gate, k}))
		const destination = (district: number) =>
			this.districts.of(4 * home.i + (district % 4), 4 * home.j + Math.floor(district / 4))
		// Once the whole realm has been checked at build time, only survey the chosen routes.
		const plan = this.plans.exits[fieldKey(home.i, home.j)]?.[index]
		if (Predicate.isNotUndefined(plan)) {
			const routes = Array.flatMap(plan, choice => {
				const gate = gates[choice[0]]
				const site = destination(choice[1])
				if (Predicate.isUndefined(gate) || Predicate.isUndefined(site)) return []
				const way = {choice, gate, site}
				return [{...way, legs: approach(this, way)}]
			})
			if (routes.length === plan.length) return routes
		}
		// None of its ways may run into a pass.
		yield* this.join({x: (home.i + 0.5) * REALM, z: (home.j + 0.5) * REALM}, 2.9 * DISTRICT)
		const ways = pipe(
			Array.range(0, 15),
			Array.map(district => Option.map(Option.fromUndefinedOr(destination(district)), site => ({district, site}))),
			Array.getSomes,
			sites =>
				Array.cartesianWith(gates, sites, (gate, target) => {
					const dx = target.site.x - gate.at.x
					const dz = target.site.z - gate.at.z
					const run = exactHypot(dx, dz)
					const ahead = (dx * gate.out.x + dz * gate.out.z) / run
					const climb = Math.abs(target.site.y - gate.at.y)
					const prefer = gate.front ? 0.84 : 1
					const maxRun = gate.front ? 340 : 280
					return {
						choice: [gate.k, target.district] as const,
						cost:
							ahead > -0.2 && climb < run * 0.25 && run < maxRun
								? (run * (1.3 - 0.3 * ahead) + climb * 1.5) * prefer
								: Infinity,
						gate,
						site: target.site
					}
				}),
			Array.filter(way => way.cost < Infinity),
			Array.sort(byCost)
		)
		const first = yield* opened(this, ways)
		return Array.getSomes([
			first,
			yield* opened(
				this,
				Array.filter(
					ways,
					way => wards.length >= 2 && Option.exists(first, one => way.gate !== one.gate && way.site !== one.site)
				)
			)
		])
	}
	// The passes within `r` metres a piece at a time: the realms they may wind through, the courts they join, then each.
	*join(at: Flat, r: number) {
		for (const one of squares(at, r + DISTRICT, REALM)) {
			yield* finish(this.realm((one[0] + 0.5) * REALM, (one[1] + 0.5) * REALM))
		}
		for (const one of squares(at, r + DISTRICT, DISTRICT)) yield* this.seek(one[0], one[1])
		for (const one of squares(at, r, DISTRICT)) {
			this.passes.of(one[0], one[1])
			yield
		}
	}
	// The first look at a corner of slate wears its gullies out, so no two corners in one piece.
	private *seek(i: number, j: number) {
		if (this.districts.has(i, j)) return
		if (Predicate.isNotUndefined(courtAt(this, i, j))) {
			this.districts.of(i, j)
			yield
			return
		}
		for (const k of Array.range(0, 15)) {
			this.raw(((i * 4 + (k % 4)) * FIELD + 20) / PITCH, ((j * 4 + Math.floor(k / 4)) * FIELD + 20) / PITCH)
			yield
		}
		this.districts.of(i, j)
		yield
	}
	// The roads of a field a piece at a time.
	*lay(i: number, j: number) {
		if (this.roads.has(i, j)) return
		const at = {x: i * FIELD + 20, z: j * FIELD + 20}
		yield* this.join(at, DISTRICT)
		for (const one of squares(at, FIELD, REALM)) yield* this.leaving(one[0], one[1])
		this.roads.of(i, j)
	}
	// What one realm holds: a bowl under a ridge, its towns, or neither.
	private *survey(i: number, j: number) {
		const bowl = cirque(i, j, this.seed)
		yield
		const town = yield* settle(i, j, this.seed, {
			bowl,
			gorge: (x, z) => {
				const fall = this.gorgeAt(x, z)
				return Predicate.isNotUndefined(fall) && exactHypot(x - fall.x, z - fall.z) < 44
			},
			plan: Option.fromUndefinedOr(this.plans.towns[fieldKey(i, j)]),
			read: (x, z) => this.raw(Math.floor(x / PITCH), Math.floor(z / PITCH))
		})
		return {bowl, town}
	}
	private settling(i: number, j: number) {
		return new Errand(this.survey(i, j))
	}
	realm(x: number, z: number) {
		return this.realms.of(Math.floor(x / REALM), Math.floor(z / REALM))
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
	// Whether a circle would stand between a gate and the road that comes up to it.
	hides(x: number, z: number, r: number) {
		return Array.some(this.townAt(x, z)?.wards ?? [], site => site.hides(x, z, r))
	}
	raw(i: number, j: number) {
		return sample(i, j, this.seed, {falls: this.gorge(i * PITCH, j * PITCH), shore: this.shore})
	}

	// A staggered watch line: diagonally adjacent fields are 56.6 m
	// apart. Pick a dry shelf before grading it; never dam a channel.
	readonly stations = new Shelf<Option.Option<Spot & {readonly k: number}>>((i, j) => this.lookout(i, j))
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
	// One spot of a field that might carry a place, and how far the ground falls or rises about it.
	private shelf(i: number, j: number, k: number, limit: number) {
		const radius = k < 5 ? 4 : 8
		const x = i * FIELD + 20 + radius * Number.decrement(2 * scatter(i, j, this.seed + 1200 + k))
		const z = j * FIELD + 20 + radius * Number.decrement(2 * scatter(i, j, this.seed + 1300 + k))
		const fall = this.gorgeAt(x, z)
		if (Predicate.isNotUndefined(fall) && exactHypot(x - fall.x, z - fall.z) < 19) return Option.none()
		const a = Math.floor(x / PITCH)
		const b = Math.floor(z / PITCH)
		const y: number = this.raw(a, b).bed
		const result = {k, rough: 0, x, y, z}
		for (const way of AROUND) {
			const one = this.raw(a + way[0], b + way[1])
			if (one.bed <= one.water + 0.18 || y <= one.water + 0.55) return Option.none()
			result.rough = larger(result.rough, Math.abs(one.bed - y))
			// Once a peg is rougher than the best shelf the rest cannot improve it.
			if (result.rough >= limit) return Option.none()
		}
		return Option.some(result)
	}
	private lookout(i: number, j: number) {
		const radius = this.plans.watches.length / 2
		const planned = this.plans.watches[i + radius]?.[j + radius]
		if (Predicate.isNotUndefined(planned)) {
			const k = Number.decrement(Option.getOrUndefined(String.indexOf(SHELVES, planned)) ?? 0)
			return k < 0 ? Option.none() : this.shelf(i, j, k, 5)
		}
		const x = i * FIELD + 20
		const z = j * FIELD + 20
		if (this.isCourt(i, j) || this.reserved(x, z, 12) || larger(Math.abs(x), Math.abs(z)) < 40 || !this.gap(i, j)) {
			return Option.none()
		}
		// Even the first candidate has to fit on a five metre bank.
		const best = {at: Option.none<Spot & {readonly k: number}>(), rough: 5}
		forRange(0, 21, k => {
			Option.map(this.shelf(i, j, k, best.rough), shelf => {
				best.rough = shelf.rough
				best.at = Option.some(shelf)
			})
		})
		return best.at
	}

	readonly seed: number
	plans: Plans = EMPTY_PLANS
	private readonly shore: Shore
	private readonly reaches = new Shelf<Option.Option<Falls>>((i, j) => fallsAt(i, j, this.seed))
	private readonly samples = Array.allocate<Knot>(131_072)
	private readonly settledBed = new Float64Array(131_072)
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
		return this.reaches.of(Math.floor(x / STRETCH), Math.floor(z / STRETCH))
	}
	private gradeStation(x: number, z: number, node: Knot) {
		const station = Option.getOrUndefined(this.stations.of(Math.floor(x / FIELD), Math.floor(z / FIELD)))
		if (Predicate.isNotUndefined(station)) {
			const r = exactHypot(x - station.x, z - station.z)
			if (r < 12) {
				// Fade fill on the bank, not at a binary wet/dry boundary.
				// Cap the cut too: a lookout must not shear a mountain in half.
				const freeboard = larger(0, node.bed - node.water - 0.12)
				const lift = clamp(station.y - node.bed, -smaller(freeboard, 4), smaller(freeboard, 4))
				return node.bed + lift * (1 - smooth(r, 8.3, 12))
			}
		}
		return node.bed
	}
	private sink(x: number, z: number, out: Knot) {
		const knot = out
		Option.map(this.cirqueAt(x, z), bowl => {
			const cut = hollow(bowl, {x, z}, knot, this.seed)
			knot.bed = cut.bed
			knot.snow = cut.snow
		})
	}
	// Shapes the ground of a town, and says how far away it is.
	private build(x: number, z: number, out: Knot) {
		const place = this.townAt(x, z)
		if (Predicate.isUndefined(place)) return 100
		const shaped = shape(place, x, z, {axis: survey(x, z, this.seed).axis, bed: out.bed, water: out.water})
		const knot = out
		knot.bed = shaped.bed
		knot.water = shaped.water
		return outside(place, x, z)
	}
	// No location is a cache key by itself. A collision, eviction or a teleport
	// can only cost another evaluation, never return somebody else's terrain.
	private graded(i: number, j: number) {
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
		this.sink(x, z, fresh)
		const away = this.build(x, z, fresh)
		const open = smooth(away, 0.4, 15)
		// A road stays out of a gorge; on limestone it is graded over the step of the river.
		const isGorge = fresh.fall > 0 && Predicate.isNotUndefined(this.gorgeAt(x, z))
		if (larger(Math.abs(x), Math.abs(z)) > 32 && !isGorge && open > 0) {
			if (open === 1) fresh.bed = this.gradeStation(x, z, fresh)
			this.pave(x, z, away, fresh)
		}
		this.court(x, z, fresh)
		this.samples[key] = fresh
		this.settledBed[key] = Infinity
		return fresh
	}
	// Distant tiles take every fourth knot. Checking a single neighbour there would
	// grade another, otherwise unused, knot. Prove a whole district drains at build
	// time, or leave every check intact. Never infer anything about finer knots.
	drainsOf(radius: number) {
		const line = Array.makeBy(DISTRICT_CELLS / COARSE, k => k * COARSE)
		return choices(radius, (i, j) =>
			Array.some(line, a =>
				Array.some(line, b => {
					const x = i * DISTRICT_CELLS + a
					const z = j * DISTRICT_CELLS + b
					return this.node(x, z).bed !== this.unfilled(x, z)
				})
			)
				? 0
				: -1
		)
	}
	private drains(i: number, j: number) {
		if (i % COARSE !== 0 || j % COARSE !== 0) return false
		const radius = this.plans.drains.length / 2
		return this.plans.drains[Math.floor(i / DISTRICT_CELLS) + radius]?.[Math.floor(j / DISTRICT_CELLS) + radius] === '-'
	}
	// Test the six edges of the actual triangles, always against the unfilled
	// grade. A filled neighbour must not lift a second one on a later visit.
	node(i: number, j: number) {
		return this.fillPit(this.graded(i, j), Infinity)
	}
	private unfilled(i: number, j: number) {
		const near = this.graded(i, j)
		const raw = this.settledBed[(i % 256) * 256 + (j % 256) + 65_536] ?? Infinity
		return raw === Infinity ? near.bed : raw
	}
	private fillPit(out: Knot, neighbour: number) {
		const point = out
		const key = (point.i % 256) * 256 + (point.j % 256) + 65_536
		const bed = this.settledBed[key]
		if (Predicate.isNotUndefined(bed) && bed !== Infinity) return point
		this.settledBed[key] = point.bed
		if (point.bed <= point.water || larger(Math.abs(point.i), Math.abs(point.j)) <= 25) return point
		const limit = point.bed + 0.35
		if (neighbour <= limit) return point
		if (this.drains(point.i, point.j)) return point
		const rim = {low: Infinity}
		for (const pair of RIM) {
			const [di, dj] = pair
			const h = this.unfilled(point.i + di, point.j + dj)
			if (h <= limit) return point
			rim.low = smaller(rim.low, h)
		}
		point.bed = rim.low - 0.1
		return point
	}
	private verge(d: number, away: number, out: Knot) {
		const x = out.i * PITCH
		const z = out.j * PITCH
		if (d <= 4 || away <= 9 || out.bed <= out.water + 0.15) return
		const knot = out
		const shelf = Option.getOrUndefined(this.shoulders.of(Math.floor(x / FIELD), Math.floor(z / FIELD)))
		if (Predicate.isNotUndefined(shelf)) {
			const r2 = (shelf.x - x) ** 2 + (shelf.z - z) ** 2
			const share = (1 - smooth(r2, 10, 36)) * smooth(d, 4, 10)
			const lift = clamp(shelf.y - knot.bed, -2, 2)
			knot.bed += share * lift
		}
	}
	// Lays the road, `away` metres from the nearest town.
	private pave(x: number, z: number, away: number, out: Knot) {
		const road = trailAt(this.roads.of(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z)
		if (road.d >= 100) return
		const knot = out
		if (road.spans) {
			// Only what would stand in the deck is taken away.
			knot.bed = lerp(smaller(knot.bed, road.deck - 0.4), knot.bed, smooth(Math.sqrt(road.d), 3, 7))
			return
		}
		// A road passes a town at a distance, unless it leads into it.
		const kept = road.gate ? smooth(away, 0.4, 2) : smooth(away, 2, 9)
		// The way comes down to the river and wades it: never a dam. Away from it a shelf is climbed in a cutting, and
		// the still water of a lake is crossed on a causeway.
		const dry = knot.bed > knot.water
		// At a fall the two banks can be ten metres apart. The pass, not
		// the local head of water, determines the grade through the cut.
		const height: number = road.y
		const bank = clamp(3.4 + 0.9 * Math.abs(height - knot.bed), 5, 10)
		knot.bed = lerp(height, knot.bed, 1 - kept * (1 - smooth(Math.sqrt(road.d), 1.85, bank)))
		this.verge(road.d, away, knot)
		// A true gorge has two connected pools. Never cut the surface
		// of either one to drain an approach on the bank.
		const gorge = this.gorgeAt(x, z)
		if (Predicate.isNotUndefined(gorge) && exactHypot(x - gorge.x, z - gorge.z) < 25) return
		// A dry cut must not expose the hidden water table as a new
		// river running up the bank. Leave actual lakes level beside a
		// causeway. Only a submerged ford needs to limit wading depth.
		if (dry) knot.water = smaller(knot.water, knot.bed - 0.4)
		else if (road.d < 4) knot.water = smaller(knot.water, knot.bed + FORD)
	}
	// Levels the ground a settlement stands on.
	private court(x: number, z: number, out: Knot) {
		const site = this.districts.of(Math.floor(x / DISTRICT), Math.floor(z / DISTRICT))
		if (Predicate.isUndefined(site)) return
		const radius = larger(Math.abs(x - site.x), Math.abs(z - site.z))
		if (radius >= 30) return
		const knot = out
		// A high bank runs out further, but never over the border of the district.
		const border = smaller(inset(x), inset(z))
		const run = smaller(smaller(10, border), larger(0, Math.abs(knot.bed - site.y) - 3) * 2.5)
		// A river beside the court keeps its bed.
		const dry = radius > 14 ? smooth(Math.abs(survey(x, z, this.seed).axis), 4, 8) : 1
		// Nor is its bank ever thrown up over a road or a bridge that comes by.
		const legs = this.roads.of(Math.floor(x / FIELD), Math.floor(z / FIELD))
		const road = radius > 14 ? 1 - smooth(distanceToRoad(legs, x, z), 1.85, 5) : 0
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
		// A triangle already supplies two of each corner's six neighbours.
		// Even a previously filled corner can rule out a pit: fills only raise the bed.
		const near = this.graded(i, j)
		const far = this.graded(r, t)
		const beside = this.graded(a > b ? r : i, a > b ? j : t)
		this.asked.near = this.fillPit(near, smaller(far.bed, beside.bed))
		this.asked.far = this.fillPit(far, smaller(near.bed, beside.bed))
		this.asked.beside = this.fillPit(beside, smaller(near.bed, far.bed))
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

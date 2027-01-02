// Who settled in a realm: a city beside its fall where the river steps down, up to three smaller places wherever the land
// is dry and lies well. Everything about them is read from the land alone, so it is the same from every side.
import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {biomeAt} from './biomes.ts'
import {hollows} from './blackcomb.ts'
import type {Cirque} from './blackcomb.ts'
import {exactHypot} from './exact.ts'
import {carve, clearing, outsideFalls, path, settleFalls} from './falls.ts'
import type {Ground} from './falls.ts'
import {found, grow, HINGE} from './growth.ts'
import type {Country} from './growth.ts'
import {STOREY} from './house.ts'
import {Facing, Frame, Mason} from './mason.ts'
import type {Stamp} from './mason.ts'
import {forRange, larger, smaller} from './math.ts'
import type {Solid} from './solid.ts'
import {FIELD, REALM, scatter, survey} from './survey.ts'
import type {WardOptions} from './ward.ts'
import {FORECOURT, grade, rowAt, Site, STREET, streets} from './ward.ts'

// Far enough apart to be two places.
const APART = 90
const DECK = 0.34

export type Town = {
	readonly falls: ReturnType<typeof settleFalls>
	readonly links: readonly {readonly solids: readonly Solid[]; readonly stamps: readonly Stamp[]}[]
	readonly places: readonly (readonly Site[])[]
	readonly wards: readonly Site[]
}
export type Bare = {
	// The bowl of this realm: nobody settles there.
	readonly bowl: Option.Option<Cirque>
	// Whether a spot lies near an open-country waterfall pool that must stay undisturbed.
	readonly gorge: (x: number, z: number) => boolean
	readonly plan: Option.Option<readonly (readonly WardOptions[])[]>
	readonly read: (x: number, z: number) => {readonly bed: number; readonly fall: number; readonly water: number}
}

// Where its gates let out: both ends of the lowest street, the foot of the avenue and its head.
function endsOf(site: Site) {
	const ways = streets(site.options)
	const foot = Array.headNonEmpty(ways)
	const head = Array.lastNonEmpty(ways)
	const top = site.options.y + site.options.rows * site.options.rise * STOREY
	return Array.map(
		[
			{u: -1.8, v: STREET / 2, y: site.options.y},
			{u: site.options.length + 1.8, v: STREET / 2, y: site.options.y},
			{u: foot.u + foot.width / 2, v: -FORECOURT, y: site.options.y},
			{u: head.u + head.width / 2, v: rowAt(site.options.rows) + STREET + 2.2, y: top}
		],
		at => ({x: site.frame.east(at.u, at.v), y: at.y, z: site.frame.south(at.u, at.v)})
	)
}

// Build one paved vaulted link bridge across the short hinge gap between two adjacent wards of one town.
function linkPair(m: Mason, pair: {readonly a: Site; readonly aIdx: number; readonly b: Site; readonly bIdx: number}) {
	const best = pipe(
		endsOf(pair.a),
		Array.cartesian(endsOf(pair.b)),
		Array.reduce({d: 14, from: {x: 0, y: 0, z: 0}, to: {x: 0, y: 0, z: 0}}, (cur, ends) => {
			const d = exactHypot(ends[0].x - ends[1].x, ends[0].z - ends[1].z)
			return d > 2.2 && d < cur.d && Math.abs(ends[0].y - ends[1].y) < 1.2 ? {d, from: ends[0], to: ends[1]} : cur
		})
	)
	if (best.d >= 14) return
	const dx = best.to.x - best.from.x
	const dz = best.to.z - best.from.z
	const link = new Mason(
		new Frame({x: best.from.x, z: best.from.z}, {x: -dz / best.d, z: dx / best.d}),
		[pair.a.options.key[0], pair.a.options.key[1], pair.a.options.key[2] + pair.aIdx * 31 + pair.bIdx * 17],
		pair.a.options.style
	)
	const y = (best.from.y + best.to.y) / 2
	const half = 2.4
	link.deck({u0: 0, u1: best.d, v0: -half, v1: half, y0: y - DECK, y1: y})
	link.put('span', {u: best.d / 2, v: 0, y: y - DECK - 3.2}, Facing.Down, [best.d, 3.2, half * 2])
	for (const u of [0.8, best.d - 0.8]) {
		link.put('pier', {u, v: 0, y: y - 5.2}, Facing.Down, [1.6, 5.2 - DECK, half * 2])
		link.solid({u0: u - 0.8, u1: u + 0.8, v0: -half, v1: half, y0: y - 5.2, y1: y - DECK}, 'pier')
	}
	for (const side of [-1, 1]) {
		const v = side * (half - 0.21)
		link.solid({u0: 0.4, u1: best.d - 0.4, v0: v - 0.21, v1: v + 0.21, y0: y, y1: Number.increment(y)}, 'parapet')
		link.put('parapet', {u: best.d / 2, v, y}, side < 0 ? Facing.Down : Facing.Up, [best.d - 0.8, 1, 0.42])
	}
	link.put('streamers', {u: best.d / 2, v: 0, y: y + 3.2}, Facing.On, [half * 2.2, 4.4, 0.6])
	m.take(link)
}

function laidOut(falls: Town['falls'], places: Town['places']) {
	if (!Array.isReadonlyArrayNonEmpty(places)) return Option.none<Town>()
	const links = Array.flatMap(places, place => {
		if (place.length < 2) return []
		const m = new Mason(
			new Frame({x: 0, z: 0}, {x: 0, z: 1}),
			place[0]?.options.key ?? [0, 0, 0],
			place[0]?.options.style
		)
		forRange(0, place.length, aIdx => {
			const a = place[aIdx]
			if (Predicate.isUndefined(a)) return
			forRange(Number.increment(aIdx), place.length, bIdx => {
				const b = place[bIdx]
				if (Predicate.isNotUndefined(b)) linkPair(m, {a, aIdx, b, bIdx})
			})
		})
		return Array.isArrayEmpty(m.solids) ? [] : [{solids: m.solids, stamps: m.stamps}]
	})
	return Option.some<Town>({falls, links, places, wards: Array.flatten(places)})
}

// Pauses between any two pieces of the work.
export function* settle(i: number, j: number, seed: number, bare: Bare) {
	const falls = settleFalls(i, j, seed)
	yield
	// Only the winning lots are cached. Build their streets, houses and collisions exactly as on the server.
	const plan = Option.getOrUndefined(bare.plan)
	if (Predicate.isNotUndefined(plan)) {
		return laidOut(
			falls,
			Array.map(plan, place => Array.map(place, options => new Site(options)))
		)
	}
	const land = {
		bed: (x, z) => bare.read(x, z).bed,
		dry: (x, z) => {
			if (Math.abs(survey(x, z, seed).axis) < 8 || larger(Math.abs(x), Math.abs(z)) < 130 || bare.gorge(x, z)) {
				return false
			}
			const here = bare.read(x, z)
			return (
				here.fall === 0 &&
				here.bed > here.water + 0.6 &&
				!Option.exists(bare.bowl, bowl => hollows(bowl, x, z, 14)) &&
				!(Predicate.isNotUndefined(falls) && clearing(falls, x, z))
			)
		},
		rises: (x, z) => {
			const dx = survey(x + 12, z, seed).continent - survey(x - 12, z, seed).continent
			const dz = survey(x, z + 12, seed).continent - survey(x, z - 12, seed).continent
			const steep = larger(1e-6, exactHypot(dx, dz))
			return {x: dx / steep, z: dz / steep}
		},
		within: (x, z) => Math.floor(x / REALM) === i && Math.floor(z / REALM) === j
	} satisfies Country
	const town = {places: Array.empty<readonly Site[]>()}
	if (Predicate.isNotUndefined(falls)) town.places = [yield* grow(falls.homes, land, 6)]
	for (const nth of Array.range(Predicate.isUndefined(falls) ? 0 : 1, 2)) {
		const standing = Array.flatten(town.places)
		const open = {
			...land,
			dry: (x: number, z: number) => Array.every(standing, site => site.beyond(x, z) > APART) && land.dry(x, z)
		}
		for (const first of Option.toArray(yield* found({i, j, seed}, nth, (x, z) => biomeAt(x, z, seed).style, open))) {
			// Primary places grow into multi-ward hill towns; secondary ones into 2–3 ward villages.
			const roll = scatter(i, j, seed + 7000 + nth)
			const most = nth === 0 ? 3 + Math.floor(roll * 3) : 2 + Math.floor(roll * 2)
			town.places = [...town.places, yield* grow(first, open, most)]
		}
	}
	return laidOut(falls, town.places)
}

// What one field holds of a town: every solid and every drawn part whose middle lies there, and all that reaches in.
export function wardsAt(town: Town, i: number, j: number) {
	return Array.filter(town.wards, site => site.beyond((i + 0.5) * FIELD, (j + 0.5) * FIELD) < FIELD * 0.75 + 5)
}
export function holding(town: Town, i: number, j: number) {
	const x = i * FIELD
	const z = j * FIELD
	const built: readonly Town['links'][number][] = [
		...(Predicate.isUndefined(town.falls) ? [] : [town.falls.works]),
		...town.links,
		...Array.map(wardsAt(town, i, j), Struct.get('ward'))
	]
	const near = Array.flatMap(built, one =>
		Array.filter(one.solids, s => s.x1 >= x && s.x0 < x + FIELD && s.z1 >= z && s.z0 < z + FIELD)
	)
	return {
		near,
		solids: Array.filter(near, s => Math.floor(s.centre.x / FIELD) === i && Math.floor(s.centre.z / FIELD) === j),
		stamps: Array.flatMap(built, one =>
			Array.filter(one.stamps, s => Math.floor(s.at[0] / FIELD) === i && Math.floor(s.at[2] / FIELD) === j)
		)
	}
}

// Shape the land to the plan. Everything fades out before the realm ends.
export function shape(town: Town, x: number, z: number, ground: Ground & {readonly axis: number}) {
	const carved = Predicate.isUndefined(town.falls) ? ground : carve(town.falls, x, z, ground)
	const graded = grade(town.wards, x, z, carved)
	// The shoulders of the bridge end at the first house.
	const settled = Array.some(town.wards, site => site.beyond(x, z) === 0)
	return Predicate.isUndefined(town.falls) || settled ? graded : path(town.falls, x, z, graded)
}

// Where a road may reach a settlement: first the grand Foot Gate of each climbing avenue (framing the stairs and summit keep),
// plus open ends of the lowest contour street and upper exits of non-landmark wards.
export function gatesOf(town: Town, place: readonly Site[]) {
	return Array.flatMap(place, site => {
		const ways = streets(site.options)
		const footWay = Array.headNonEmpty(ways)
		const headWay = Array.lastNonEmpty(ways)
		const footU = footWay.u + footWay.width / 2
		const headU = headWay.u + headWay.width / 2
		const topY = site.options.y + site.options.rows * site.options.rise * STOREY
		return Array.filter(
			[
				{
					at: {x: site.frame.east(footU, -FORECOURT), y: site.options.y, z: site.frame.south(footU, -FORECOURT)},
					front: true,
					out: {x: -site.options.uphill.x, z: -site.options.uphill.z},
					side: 0
				},
				...(site.options.landmark
					? []
					: [
							{
								at: {x: site.frame.east(headU, site.deep + 2.2), y: topY, z: site.frame.south(headU, site.deep + 2.2)},
								front: false,
								out: {x: site.options.uphill.x, z: site.options.uphill.z},
								side: 0
							}
						]),
				...Array.map(
					[
						{out: -1, u: -1.8},
						{out: 1, u: site.options.length + 1.8}
					],
					end => ({
						at: {x: site.frame.east(end.u, STREET / 2), y: site.options.y, z: site.frame.south(end.u, STREET / 2)},
						front: false,
						out: {x: site.options.uphill.z * end.out, z: -site.options.uphill.x * end.out},
						side: end.out
					})
				)
			],
			gate => {
				const x6 = gate.at.x + gate.out.x * 6
				const z6 = gate.at.z + gate.out.z * 6
				const x13 = gate.at.x + gate.out.x * 13
				const z13 = gate.at.z + gate.out.z * 13
				return (
					!(gate.side !== 0 && site.options.river === (gate.side < 0 ? 0 : 1)) &&
					Array.every(
						town.wards,
						other => other === site || (other.beyond(x6, z6) > 5 && other.beyond(x13, z13) > 8)
					) &&
					(Predicate.isUndefined(town.falls) || !clearing(town.falls, x13, z13))
				)
			}
		)
	})
}

// Metres outside the ground a town keeps for itself, the slopes between two wards included.
export function outside(town: Town, x: number, z: number) {
	const best = {near: Infinity, next: Infinity}
	for (const site of town.wards) {
		const away = site.beyond(x, z)
		best.next = smaller(best.next, larger(best.near, away))
		best.near = smaller(best.near, away)
	}
	const wards = smaller(best.near, best.near + best.next - HINGE * 2)
	return Predicate.isUndefined(town.falls) ? wards : smaller(wards, outsideFalls(town.falls, x, z))
}

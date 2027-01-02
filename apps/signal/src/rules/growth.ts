// A town grows ward by ward: beside one that stands already its streets keep the same levels, above it the new ward
// begins at the top street, below it it ends at the lowest. Sites on hills and beside rivers are preferred over flat plains.
import {Array, Number, Option, Order, Predicate, Schema, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import {STOREY} from './house.ts'
import type {Style} from './mason.ts'
import {clamp, larger, lerp, smaller} from './math.ts'
import type {Flat} from './math.ts'
import {REALM, scatter, survey} from './survey.ts'
import {Crown, rowAt, Site, STREET, SUMMIT} from './ward.ts'
import type {Rise} from './ward.ts'

const LENGTHS = [46, 38, 32, 26] as const
// How far along its neighbour's edge a ward may slide, in metres.
const SLIPS = [0, 10, -10, 20, -20] as const
// Terraces for a slope, level streets for a plain; favour multi-row terraced towns.
const SHAPES = [
	{rise: 1, rows: 3},
	{rise: 1, rows: 2},
	{rise: 1, rows: 4},
	{rise: 0, rows: 2},
	{rise: 0, rows: 3},
	{rise: 0, rows: 1}
] as const
export const HINGE = 6.2
const ABOUT = Array.cartesian([-30, 0, 30], [-30, 0, 30])

type Side = typeof Side.Type
const Side = Schema.Literals(['on', 'up', 'back', 'down'])
export type Country = {
	// The bare land, and which way it rises.
	readonly bed: (x: number, z: number) => number
	readonly dry: (x: number, z: number) => boolean
	readonly rises: (x: number, z: number) => Flat
	// Whether a place is still free and within the town's own realm.
	readonly within: (x: number, z: number) => boolean
}
type Shape = {readonly length: number; readonly rise: Rise; readonly rows: number}

export function crownFor(i: number, j: number, nth: number, seed: number): Crown {
	const index = Math.floor(scatter(i * 7 + nth, j * 11 - nth, seed + 4099) * Crown.literals.length)
	return Crown.literals[index] ?? 'citadel'
}

export function pegs(site: Site, margin: number) {
	return Array.flatMap([-margin, site.options.length / 2, site.options.length + margin], u =>
		Array.map([-margin, site.deep / 2, site.deep + margin], v => ({
			x: site.frame.east(u, v),
			z: site.frame.south(u, v)
		}))
	)
}

// Close enough together that no river slips between two of them.
function plots(site: Site) {
	return Array.flatMap(Array.range(0, 5), a =>
		Array.map(Array.range(0, 5), b => ({
			x: site.frame.east((site.options.length * a) / 5, (site.deep * b) / 5),
			z: site.frame.south((site.options.length * a) / 5, (site.deep * b) / 5)
		}))
	)
}

function apart(a: Site, b: Site) {
	return (
		Array.every(pegs(a, 0), at => b.beyond(at.x, at.z) > 4.2) &&
		Array.every(pegs(b, 0), at => a.beyond(at.x, at.z) > 4.2)
	)
}

// Whether a ward can carry the summit keep plinth cleanly inside the realm, on dry ground, clear of every sibling ward.
function canCrown(site: Site, others: readonly Site[], land: Country) {
	const promoted = new Site({...site.options, landmark: true})
	return (
		Array.every(pegs(promoted, 16), at => land.within(at.x, at.z)) &&
		Array.every(plots(promoted), at => land.dry(at.x, at.z)) &&
		Array.every(others, other => other === site || apart(promoted, other))
	)
}

// How far the bare ground lies above what the ward asks for, at its corners and in the middle.
function errors(site: Site, land: Country) {
	return Array.map(
		[
			{share: 0.1, v: -4},
			{share: 0.5, v: site.deep / 2},
			{share: 0.9, v: -4},
			{share: 0.1, v: site.deep + 4},
			{share: 0.9, v: site.deep + 4}
		],
		at => {
			const u = site.options.length * at.share
			const want = site.options.y + (clamp(at.v, 0, rowAt(site.options.rows)) / rowAt(1)) * site.options.rise * STOREY
			return land.bed(site.frame.east(u, at.v), site.frame.south(u, at.v)) - want
		}
	)
}

type Plan = {readonly nth: number; readonly parent: Site; readonly seed: number; readonly side: Side}

// Beside, above or below a ward, turned halfway to the slope it will stand on.
type Cut = Shape & {readonly slip: number}
function neighbour(plan: Plan, land: Country, cut: Cut) {
	const deep = rowAt(cut.rows) + STREET
	const beside = plan.side === 'on' || plan.side === 'back'
	const outward = plan.side === 'on' ? plan.parent.options.length + HINGE + cut.length / 2 : -HINGE - cut.length / 2
	const u = beside ? outward : plan.parent.options.length / 2 + cut.slip
	const above = plan.side === 'up' ? plan.parent.deep + HINGE + deep / 2 : -HINGE - deep / 2
	const v = beside ? plan.parent.deep / 2 + cut.slip : above
	const x = plan.parent.frame.east(u, v)
	const z = plan.parent.frame.south(u, v)
	const local = land.rises(x, z)
	const turn = {
		x: lerp(plan.parent.options.uphill.x, local.x, 0.55),
		z: lerp(plan.parent.options.uphill.z, local.z, 0.55)
	}
	const long = exactHypot(turn.x, turn.z)
	// Never back to back: a ward that would turn more than about forty degrees keeps to its neighbour's lines.
	const uphill =
		local.x * plan.parent.options.uphill.x + local.z * plan.parent.options.uphill.z > 0.2 && long > 0.1
			? {x: turn.x / long, z: turn.z / long}
			: plan.parent.options.uphill
	const levels = {
		back: plan.parent.options.y,
		down: plan.parent.options.y - cut.rows * cut.rise * STOREY,
		on: plan.parent.options.y,
		up: plan.parent.options.y + plan.parent.options.rows * plan.parent.options.rise * STOREY
	}
	return new Site({
		at: {
			x: x - (uphill.z * cut.length) / 2 - (uphill.x * deep) / 2,
			z: z + (uphill.x * cut.length) / 2 - (uphill.z * deep) / 2
		},
		crown: plan.parent.options.crown,
		key: [plan.parent.options.key[0], plan.parent.options.key[1], plan.seed + plan.nth * 100],
		landmark: false,
		length: cut.length,
		rise: cut.rise,
		river: 'none',
		rows: cut.rows,
		style: plan.parent.options.style,
		uphill,
		y: levels[plan.side]
	})
}

// The bare land of some country is worked out a stretch at a time, each a moment's work: pauses after every stretch.
function* tread(land: Country, spots: readonly Flat[]) {
	for (const at of spots) {
		land.bed(at.x, at.z)
		yield
	}
}
// The first of so many tries that comes to something. Pauses after each.
function* seek<A>(most: number, attempt: (nth: number) => Option.Option<A>) {
	for (const nth of Array.range(0, Number.decrement(most))) {
		const fits = attempt(nth)
		yield
		if (Option.isSome(fits)) return fits
	}
	return Option.none<A>()
}

const byDigging = Order.mapInput(Number.Order, (one: {readonly cut: number}) => one.cut)
type Parent = {readonly parent: Site; readonly seed: number}
// The wards that fit beside one that stands, asked side by side.
function* around(from: Parent, before: readonly Site[], land: Country, most: number) {
	const town = {wards: before}
	for (const side of Side.literals) {
		if (town.wards.length >= most) return town.wards
		if (!((from.parent.options.river === 0 && side === 'back') || (from.parent.options.river === 1 && side === 'on'))) {
			const plan = {nth: town.wards.length, parent: from.parent, seed: from.seed, side}
			const first = Math.floor(scatter(plan.seed, plan.nth, 71) * 2)
			yield* tread(land, pegs(neighbour(plan, land, {length: LENGTHS[0], rise: 0, rows: 3, slip: 0}), 0))
			const cheapest = yield* seek((LENGTHS.length - first) * SLIPS.length, k => {
				const length = LENGTHS[first + Math.floor(k / SLIPS.length)] ?? LENGTHS[0]
				const slip = SLIPS[k % SLIPS.length] ?? 0
				return pipe(
					Array.map(SHAPES, shape => neighbour(plan, land, {...shape, length, slip})),
					Array.filter(site => {
						if (
							!Array.every(pegs(site, 19), at => land.within(at.x, at.z)) ||
							!Array.every(plots(site), at => land.dry(at.x, at.z)) ||
							!Array.every(town.wards, other => apart(site, other))
						) {
							return false
						}
						// Ensure adding this ward never leaves the whole town without a clear, non-overlapping summit keep site.
						const next = Array.append(town.wards, site)
						return Array.some(next, one => canCrown(one, next, land))
					}),
					// Terraced multi-row wards earn their digging.
					Array.map(site => ({
						cut:
							Array.reduce(errors(site, land), 0, (worst, one) => larger(worst, Math.abs(one))) -
							site.options.rows * 0.95 -
							site.options.rise * 0.65,
						site
					})),
					Array.filter(one => one.cut < 5.2),
					Array.match({onEmpty: Option.none<Site>, onNonEmpty: fits => Option.some(Array.min(fits, byDigging).site)})
				)
			})
			town.wards = Option.match(cheapest, {onNone: () => town.wards, onSome: site => Array.append(town.wards, site)})
		}
	}
	return town.wards
}

// Promote the single highest ward of a town whose summit keep plinth fits dry, in-realm, and clear of sibling wards.
function crownTown(wards: readonly Site[], land: Country) {
	const best = Array.reduce(wards, -1, (pick, site, idx) => {
		if (!canCrown(site, wards, land)) return pick
		const top = site.options.y + site.options.rows * site.options.rise * STOREY
		const cur = wards[pick]
		const curTop = Predicate.isUndefined(cur) ? -Infinity : cur.options.y + cur.options.rows * cur.options.rise * STOREY
		if (top > curTop + 0.1) return idx
		if (Math.abs(top - curTop) <= 0.1 && Predicate.isNotUndefined(cur) && site.options.rows > cur.options.rows) {
			return idx
		}
		return pick < 0 ? idx : pick
	})
	if (best < 0) return wards
	return Array.map(wards, (site, idx) =>
		site.options.landmark === (idx === best) ? site : new Site({...site.options, landmark: idx === best})
	)
}

// Pauses after every ward it tries.
export function* grow(first: Site, land: Country, most: number) {
	const seed = first.options.key[2]
	const town: {wards: readonly Site[]} = {
		wards: [first.options.landmark ? new Site({...first.options, landmark: false}) : first]
	}
	// Wards found on the way are asked in their turn.
	for (const nth of Array.range(0, Number.decrement(most))) {
		const parent = town.wards[nth]
		if (Predicate.isNotUndefined(parent)) town.wards = yield* around({parent, seed}, town.wards, land, most)
	}
	return crownTown(town.wards, land)
}

type Place = {readonly length: number; readonly nth: number; readonly x: number; readonly z: number}
type Realm = {readonly i: number; readonly j: number; readonly seed: number}
type Ask = {readonly land: Country; readonly style: (x: number, z: number) => Style}
type Best = {readonly cut: number; readonly site: Option.Option<Site>}

// Detect whether a river channel runs just beside one end of the ward so the town opens onto the water edge.
function riverEdge(site: Site, seed: number) {
	const leftAxis = Math.abs(
		survey(site.frame.east(-10, site.deep / 2), site.frame.south(-10, site.deep / 2), seed).axis
	)
	const rightAxis = Math.abs(
		survey(
			site.frame.east(site.options.length + 10, site.deep / 2),
			site.frame.south(site.options.length + 10, site.deep / 2),
			seed
		).axis
	)
	if (leftAxis < 14 && leftAxis < rightAxis) return 0 as const
	if (rightAxis < 14) return 1 as const
	return 'none' as const
}

// A first ward in open country: favours hills (terraced rises) and riverbanks over flat inland meadows.
function* weigh(best: Best, realm: Realm, place: Place, ask: Ask) {
	if (!ask.land.dry(place.x, place.z)) return best
	yield* tread(
		ask.land,
		Array.map(ABOUT, by => ({x: place.x + by[0], z: place.z + by[1]}))
	)
	const style = ask.style(place.x, place.z)
	const uphill = ask.land.rises(place.x, place.z)
	// Dramatic river-rim siting bonus when close to a valley channel without sitting in the water.
	const riverBonus = Number.between(Math.abs(survey(place.x, place.z, realm.seed).axis), {maximum: 42, minimum: 14})
		? 1.35
		: 0
	const crown = crownFor(realm.i, realm.j, place.nth, realm.seed)
	return pipe(
		SHAPES,
		Array.filter(shape => place.nth > 0 || shape.rows >= 2),
		Array.map(shape => {
			const deep = rowAt(shape.rows) + STREET + SUMMIT
			const at = {
				x: place.x - (uphill.z * place.length) / 2 - (uphill.x * deep) / 2,
				z: place.z + (uphill.x * place.length) / 2 - (uphill.z * deep) / 2
			}
			const probe = new Site({
				...shape,
				at,
				crown,
				key: [realm.i, realm.j, realm.seed + 9000 + place.nth * 1000] as const,
				landmark: false,
				length: place.length,
				river: 'none',
				style,
				uphill,
				y: 0
			})
			const river = riverEdge(probe, realm.seed)
			const options = {...probe.options, river}
			const off = errors(new Site(options), ask.land)
			const low = Array.reduce(off, Infinity, smaller)
			const high = Array.reduce(off, -Infinity, larger)
			return {
				cut: (high - low) / 2 - shape.rows * 0.85 - shape.rise * 0.9 - riverBonus - (river === 'none' ? 0 : 0.65),
				site: new Site({...options, y: (low + high) / 2})
			}
		}),
		Array.reduce(best, (held: Best, one) =>
			one.cut < held.cut &&
			Array.every([...plots(one.site), ...pegs(one.site, 18)], at => ask.land.dry(at.x, at.z)) &&
			canCrown(one.site, [], ask.land)
				? {cut: one.cut, site: Option.some(one.site)}
				: held
		)
	)
}

// Where somebody would settle: of many places, the one on a slope or river rim that fits cleanly. Pauses after each.
export function* found(
	realm: {readonly i: number; readonly j: number; readonly seed: number},
	nth: number,
	style: (x: number, z: number) => Style,
	land: Country
) {
	const held: {best: Best} = {best: {cut: 2.8, site: Option.none()}}
	for (const k of Array.range(0, 23)) {
		const key = realm.seed + 8000 + nth * 100 + k
		const x = (realm.i + 0.14 + 0.72 * scatter(realm.i, realm.j, key)) * REALM
		const z = (realm.j + 0.14 + 0.72 * scatter(realm.i, realm.j, key + 50)) * REALM
		held.best = yield* weigh(held.best, realm, {length: LENGTHS[k % 3] ?? LENGTHS[0], nth, x, z}, {land, style})
		yield
	}
	return held.best.site
}

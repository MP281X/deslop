// The plan of one 40 m field: everything that stands there, who lives there and where the hook holds. It follows from
// the seed and the field's own address alone, so every copy of the world has the same one, in whatever order it is asked.
import {Array, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import {arenaIn, besideArena} from './arenas.ts'
import {cliffRing, escarpment} from './cliffs.ts'
import {crossing} from './crossings.ts'
import type {Encounter} from './encounter.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import {larger, smaller} from './math.ts'
import {buildings, garrison} from './settlements.ts'
import type {Solid} from './solid.ts'
import {coursesOf, structureOf} from './structures.ts'
import type {Feature} from './structures.ts'
import {Vec} from './vector.ts'
import type {Leg, Site, Watershed} from './watershed.ts'
import {AXES, basin, DISTRICT, FIELD, fieldKey, scatter} from './watershed.ts'
import {growth, isClearOf, watchpost} from './wilds.ts'
import type {Plot} from './wilds.ts'

export type Field = {
	// Drawn by this field alone, however far they reach: the bare rock, then all else.
	readonly cliffs: readonly Feature[]
	readonly features: readonly Feature[]
	readonly fight: Option.Option<Encounter>
	// Two stable addresses for the hook, at most.
	readonly holds: readonly IronRing[]
	readonly i: number
	readonly j: number
	readonly ledge: Option.Option<IronRing>
	readonly rings: readonly IronRing[]
	readonly roads: readonly Leg[]
	readonly site: Option.Option<Site>
	// What stops a body: the courses of all of them.
	readonly walls: readonly Solid[]
}
// Over the lip of a fall, else at the first of 22 spots with a river to cross.
function ways(land: Watershed, plot: Plot) {
	const x = plot.i * FIELD
	const z = plot.j * FIELD
	const fall = land.gorgeAt(x + 20, z + 20)
	const rim =
		Predicate.isNotUndefined(fall) && Math.abs(fall.x - x - 20) < 13 && Math.abs(fall.z - z - 20) < 13
			? crossing(
					land,
					{angle: exactAtan2(fall.dx, -fall.dz), x: fall.x + fall.dx * 4, z: fall.z + fall.dz * 4},
					plot.seed,
					{gated: false}
				)
			: []
	if (Array.isReadonlyArrayNonEmpty(rim) || plot.seed >= 0.78) return rim
	return pipe(
		Array.range(0, 21),
		Array.findFirst(k => {
			const u = x + 14 + 12 * scatter(plot.i, plot.j, land.seed + k + 10)
			const v = z + 14 + 12 * scatter(plot.i, plot.j, land.seed + k + 40)
			if (larger(Math.abs(u), Math.abs(v)) < 40) return Option.none()
			return Option.liftPredicate(
				crossing(land, {angle: (plot.seed * Math.PI) / 6, x: u, z: v}, plot.seed, {gated: plot.seed < 0.045}),
				Array.isReadonlyArrayNonEmpty
			)
		}),
		Option.getOrElse(() => Array.empty<Feature>())
	)
}

// Whether a circle stays off the flight between two hoops.
function isAside(rings: readonly IronRing[], x: number, z: number, r: number) {
	const [first, last] = Array.map(rings, Struct.get('to'))
	return (
		Predicate.isUndefined(first) ||
		Predicate.isUndefined(last) ||
		x < smaller(first.x, last.x) - r - 2 ||
		x > larger(first.x, last.x) + r + 2 ||
		z < smaller(first.z, last.z) - r - 2 ||
		z > larger(first.z, last.z) + r + 2
	)
}

function ringsOf(features: readonly Feature[]) {
	return Array.getSomes(Array.map(features, Struct.get('ring')))
}

function scene(land: Watershed, plot: Plot, court: Option.Option<Site>) {
	const site = Option.getOrUndefined(court)
	if (Predicate.isNotUndefined(site)) {
		return {
			// Dress only the outer six metres of the embankment. The whole
			// court, both processional approaches and every road stay clear.
			cliffs: escarpment(
				land,
				plot,
				(x, z, r) => larger(Math.abs(x - site.x), Math.abs(z - site.z)) >= 14 + r && Math.abs(x - site.x) >= 2.5 + r
			),
			features: buildings(site, land),
			fight: Option.some(garrison(site, land.biome.folk))
		}
	}
	const own = arenaIn(land, plot)
	const beside = besideArena(land, plot)
	// Neither a way over nor another fight beside an arena.
	const span = Option.isSome(beside) ? [] : ways(land, plot)
	const rings = ringsOf(span)
	function isFree(list: readonly Feature[], x: number, z: number, r: number) {
		return (
			larger(Math.abs(x), Math.abs(z)) > 29 &&
			isAside(rings, x, z, r) &&
			isClearOf(list, x, z, r) &&
			Option.match(beside, {onNone: Function.constTrue, onSome: isOpen => isOpen(x, z, r)})
		)
	}
	const post = Option.isSome(beside) ? Option.none() : watchpost(land, plot, (x, z, r) => isFree(span, x, z, r))
	const fight = pipe(
		own,
		Option.orElse(() => post),
		Option.map(Struct.get('fight'))
	)
	const stones = Option.match(own, {onNone: () => [], onSome: Struct.get('cliffs')})
	const placed = [
		...span,
		...Option.toArray(Option.map(post, Struct.get('feature'))),
		...Option.match(own, {onNone: () => [], onSome: Struct.get('features')})
	]
	function isGuarded(x: number, z: number, r: number) {
		return Option.exists(fight, one => exactHypot(one.at.x - x, one.at.z - z) < r)
	}
	const cliffs = [
		...stones,
		...escarpment(
			land,
			plot,
			(x, z, r) => isFree(placed, x, z, r) && isClearOf(stones, x, z, r) && !isGuarded(x, z, r + 3.2)
		)
	]
	const grown = growth(
		land,
		plot,
		(x, z, r) => isFree(placed, x, z, r) && isFree(cliffs, x, z, 1.4) && !isGuarded(x, z, Math.sqrt(27))
	)
	return {cliffs, features: [...placed, ...grown], fight}
}

// The crown of a building with nothing above it.
function crown(land: Watershed, walls: readonly Solid[], wall: Solid) {
	const x: number = wall.centre.x
	const z: number = wall.centre.z
	if (
		structureOf(wall).hook !== 'top' ||
		wall.y1 < Number.increment(land.read(x, z, 'bed')) ||
		Array.some(walls, other => other.y1 > wall.y1 && other.covers(x, z))
	) {
		return Option.none()
	}
	const out = wall.axes[2]
	return Option.some({at: gripOn(wall, out), out, to: new Vec(x, wall.y1, z)})
}

// A dry lip with a level landing and at least three metres of relief.
function brink(land: Watershed, x: number, z: number) {
	const y = land.read(x, z, 'bed')
	if (basin(x, z) || !land.clear(x, z, 1)) return Option.none()
	return pipe(
		AXES,
		Array.findFirst(pair => land.read(x + pair[0] * 6, z + pair[1] * 6, 'bed') < y - 3),
		Option.map(pair => {
			const out = new Vec(pair[0], 0, pair[1])
			const lip = new Vec(x + out.x, land.read(x + out.x, z + out.z, 'bed'), z + out.z)
			return {at: gripOn(lip, out), out, to: new Vec(x, y, z)} satisfies IronRing
		})
	)
}

// Stop beside the trunk under a high limb, then vault clear.
function limb(tree: Solid, nth: number) {
	const out = new Vec(nth === 0 ? 1 : -1, 0, 0)
	return {
		at: gripOn(tree, out),
		out,
		to: new Vec(tree.centre.x + out.x * 1.35, tree.y1 - 3, tree.centre.z)
	} satisfies IronRing
}

export function planField(land: Watershed, i: number, j: number) {
	const site = pipe(
		land.districts.of(Math.floor((i * FIELD) / DISTRICT), Math.floor((j * FIELD) / DISTRICT)),
		Option.fromUndefinedOr,
		Option.filter(near => near.key === fieldKey(i, j))
	)
	const plot = {i, j, roads: land.roads.of(i, j), seed: scatter(i, j, land.seed)}
	const all = scene(land, plot, site)
	const walls = [
		...Array.flatMap(all.features, item => coursesOf(item.solid)),
		...Array.map(all.cliffs, Struct.get('solid'))
	]
	const rings = ringsOf(all.features)
	const isIron = Array.isReadonlyArrayNonEmpty(rings)
	const ledge = isIron ? Option.none<IronRing>() : cliffRing(land, all.cliffs, walls)
	// Natural holds are not drawn as iron: the sign sits on the crown, parapet or break of slope that is there anyway.
	const targets = isIron
		? rings
		: Array.take(
				Array.getSomes([
					Array.findFirst(walls, wall => crown(land, walls, wall)),
					ledge,
					Array.findFirst([10, 20, 30], dx => brink(land, i * FIELD + dx, j * FIELD + 20))
				]),
				2
			)
	const trees = pipe(
		walls,
		Array.filter(tree => structureOf(tree).hook === 'limb' && tree.y1 - tree.y0 >= 7),
		Array.take(isIron ? 0 : 2 - targets.length)
	)
	return {
		...all,
		holds: [...targets, ...Array.map(trees, limb)],
		i,
		j,
		ledge,
		rings,
		roads: plot.roads,
		site,
		walls
	} satisfies Field
}

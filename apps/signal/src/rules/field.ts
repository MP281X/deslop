// The plan of one 40 m field: everything that stands there, who lives there and where the hook holds. It follows from
// the seed and the field's own address alone, so every copy of the world has the same one, in whatever order it is asked.
import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {cliffRing, escarpment} from './cliffs.ts'
import {crossing} from './crossings.ts'
import {elderOf} from './elders.ts'
import type {Encounter} from './encounter.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import {mooringsOf} from './falls.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import type {Stamp} from './mason.ts'
import {larger, smaller} from './math.ts'
import {perches} from './perches.ts'
import {placeAt, ROOM} from './places.ts'
import {arenaOf, isAlone, watchOf} from './posts.ts'
import {buildings, garrison, worksOf} from './settlements.ts'
import type {Solid} from './solid.ts'
import {dress, timber} from './stock.ts'
import {coursesOf, structureOf} from './structures.ts'
import type {Feature} from './structures.ts'
import {AXES, basin, DISTRICT, FIELD, fieldKey, scatter} from './survey.ts'
import {holding} from './town.ts'
import {Vec} from './vector.ts'
import {viaducts} from './viaducts.ts'
import {distanceToRoad} from './watershed.ts'
import type {Leg, Site, Watershed} from './watershed.ts'
import {waysideAt} from './waysides.ts'
import {growth, isClearOf, patrol, sentry, watchpost} from './wilds.ts'
import type {Plot} from './wilds.ts'

// Metres between those who walk a road and those who keep a court.
const APART = 64

export type Field = {
	// Drawn by this field alone, however far they reach: the bare rock, then all else.
	readonly cliffs: readonly Feature[]
	readonly features: readonly Feature[]
	readonly fight: Option.Option<Encounter>
	// Two stable addresses for the hook, at most.
	readonly holds: readonly IronRing[]
	readonly i: number
	readonly j: number
	readonly roads: readonly Leg[]
	readonly site: Option.Option<Site>
	// The drawn parts of what was built or grown there in many pieces: towns, small places, great trees.
	readonly stamps: readonly Stamp[]
	// What stops a body: the courses of all of them.
	readonly walls: readonly Solid[]
}
// Over the lip of a fall, else at the first of 22 spots with a river to cross.
function ways(land: Watershed, plot: Plot) {
	if (Array.some(plot.roads, leg => Option.isSome(leg.spans))) return []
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
	if (Array.isReadonlyArrayNonEmpty(rim) || plot.seed >= 0.78 || land.reserved(x + 20, z + 20, 30)) return rim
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

// Whether a company that walks a road there would come to the aid of one that keeps a court.
function isCrowded(land: Watershed, x: number, z: number) {
	return Array.some([-APART, APART], dx =>
		Array.some([-APART, APART], dz => {
			const site = land.districts.of(Math.floor((x + dx) / DISTRICT), Math.floor((z + dz) / DISTRICT))
			return Predicate.isNotUndefined(site) && exactHypot(site.x - x, site.z - z) < APART
		})
	)
}

// Where a road runs far from any post, some of them walk it.
function roadside(land: Watershed, plot: Plot) {
	const at = {x: plot.i * FIELD + 20, z: plot.j * FIELD + 20}
	if (plot.seed > 0.4 || land.reserved(at.x, at.z, 40) || larger(Math.abs(at.x), Math.abs(at.z)) < 60) {
		return Option.none()
	}
	return Option.filter(
		patrol(plot, sentry(land, plot, {...at, y: land.read(at.x, at.z, 'bed'), yaw: 0}), 12),
		beat => !isCrowded(land, beat.at.x, beat.at.z)
	)
}

function* scene(land: Watershed, plot: Plot, court: Option.Option<Site>) {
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
			elder: Option.none(),
			features: buildings(site),
			fight: Option.some(garrison(site, land.biomeAt(site.x, site.z).folk)),
			place: Option.none(),
			wayside: Option.none()
		}
	}
	const span = ways(land, plot)
	const rings = ringsOf(span)
	function isFree(list: readonly Feature[], x: number, z: number, r: number) {
		return larger(Math.abs(x), Math.abs(z)) > 29 && isAside(rings, x, z, r) && isClearOf(list, x, z, r)
	}
	yield
	const place = pipe(
		land.stations.of(plot.i, plot.j),
		Option.filter(at => isFree(span, at.x, at.z, ROOM)),
		Option.flatMap(at => placeAt(land, plot, at))
	)
	yield
	const bridges = Array.filter(plot.roads, leg => Option.isSome(leg.spans))
	// A lone stone and its guard, not under a bridge, where nothing larger fits.
	const post = Option.isSome(place)
		? Option.none()
		: watchpost(land, plot, (x, z, r) => isFree(span, x, z, r) && distanceToRoad(bridges, x, z) > Number.increment(r))
	const placed = [...span, ...Option.toArray(Option.map(post, Struct.get('feature')))]
	yield
	const wayside = waysideAt(
		land,
		plot,
		(x, z, r) =>
			isFree(placed, x, z, r) &&
			!land.reserved(x, z, r) &&
			!Option.exists(place, one => exactHypot(one.x - x, one.z - z) < 20)
	)
	yield
	const fight = pipe(
		place,
		Option.map(one => sentry(land, plot, one.guard)),
		Option.orElse(() =>
			Option.map(post, one =>
				pipe(
					patrol(plot, one.fight, 14),
					Option.filter(beat => plot.seed < 0.6 && !isCrowded(land, beat.at.x, beat.at.z)),
					Option.getOrElse(() => one.fight)
				)
			)
		),
		Option.orElse(() => roadside(land, plot))
	)
	const kept = [...Option.toArray(place), ...Option.toArray(wayside)]
	yield
	const elder = elderOf(
		land,
		plot,
		(x, z) =>
			isFree(placed, x, z, 5.5) &&
			!Array.some(kept, one => exactHypot(one.x - x, one.z - z) < 15) &&
			!Option.exists(fight, one => exactHypot(one.at.x - x, one.at.z - z) < 7)
	)
	// Rock and wood keep clear of towns, of bowls and of whatever is built or grown there.
	function isOpen(x: number, z: number, r: number, margin: number) {
		return !(
			land.reserved(x, z, r + margin) ||
			Option.exists(elder, tree => exactHypot(tree.x - x, tree.z - z) < r + 6.5) ||
			Array.some(kept, one => exactHypot(one.x - x, one.z - z) < r + ROOM) ||
			Option.exists(fight, one => exactHypot(one.at.x - x, one.at.z - z) < r + 3.2)
		)
	}
	yield
	const cliffs = escarpment(land, plot, (x, z, r) => isFree(placed, x, z, r) && isOpen(x, z, r, 0.6))
	yield
	const grown = growth(
		land,
		plot,
		(x, z, r) => isFree(placed, x, z, r) && isFree(cliffs, x, z, 1.4) && isOpen(x, z, 2, 0.4)
	)
	return {cliffs, elder, features: [...placed, ...grown], fight, place, wayside}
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
		support: tree,
		to: new Vec(tree.centre.x + out.x * 1.35, tree.y1 - 3, tree.centre.z)
	}
}

// Pauses between any two pieces of the work.
export function* layOut(land: Watershed, i: number, j: number) {
	const site = pipe(
		land.districts.of(Math.floor((i * FIELD) / DISTRICT), Math.floor((j * FIELD) / DISTRICT)),
		Option.fromUndefinedOr,
		Option.filter(near => near.key === fieldKey(i, j))
	)
	const plot = {i, j, roads: land.roads.of(i, j), seed: scatter(i, j, land.seed)}
	const all = yield* scene(land, plot, site)
	const town = Option.fromUndefinedOr(land.townAt(i * FIELD + 20, j * FIELD + 20))
	const held = Option.map(town, one => holding(one, i, j))
	yield
	const built = [
		...Option.toArray(held),
		...Option.toArray(all.elder),
		...Option.toArray(all.place),
		...Option.toArray(all.wayside),
		...Array.map(Option.toArray(site), one => worksOf(one, land.seed, land.biomeAt(one.x, one.z).style)),
		...viaducts(land, plot)
	]
	yield
	const walls = [
		...Array.flatMap(built, Struct.get('solids')),
		...Array.flatMap(all.features, item => coursesOf(item.solid)),
		...Array.map(all.cliffs, Struct.get('solid'))
	]
	// Those of the neighbours in the same town stand in the way as well.
	const near = [...walls, ...Array.flatMap(Option.toArray(held), Struct.get('near'))]
	const rings = ringsOf(all.features)
	const moored = pipe(
		town,
		Option.flatMap(one => Option.fromUndefinedOr(one.falls)),
		Option.toArray,
		Array.flatMap(falls => mooringsOf(falls, walls, land))
	)
	yield
	const others = Array.filter(
		walls,
		wall => !Array.some(moored, one => wall.covers(one.at.x - one.out.x, one.at.z - one.out.z))
	)
	const isIron = Array.isReadonlyArrayNonEmpty(rings)
	// Natural holds are not drawn as iron: the sign sits on the crown, parapet or break of slope that is there anyway.
	const targets = isIron
		? rings
		: Array.take(
				[
					...moored,
					...perches(others, near),
					...Array.getSomes([
						Array.findFirst(others, wall => crown(land, near, wall)),
						cliffRing(land, all.cliffs, near),
						Array.findFirst([10, 20, 30], dx => brink(land, i * FIELD + dx, j * FIELD + 20))
					])
				],
				2
			)
	yield
	const trees = pipe(
		walls,
		Array.filter(tree => structureOf(tree).hook === 'limb' && tree.y1 - tree.y0 >= 7),
		Array.take(isIron ? 0 : 2 - targets.length)
	)
	const dressed = dress(Array.flatMap(built, Struct.get('stamps')))
	for (const item of all.features) timber(item.solid)

	return {
		cliffs: all.cliffs,
		features: all.features,
		fight: pipe(
			all.fight,
			Option.orElse(() => Option.flatMap(town, one => watchOf(land, one, i, j))),
			Option.filter(one => isAlone(land, one.at)),
			great => Option.orElse(arenaOf(land, i, j), () => great)
		),
		holds: [...targets, ...Array.map(trees, limb)],
		i,
		j,
		roads: plot.roads,
		site,
		stamps: dressed.stamps,
		walls: [...walls, ...dressed.targets]
	} satisfies Field
}

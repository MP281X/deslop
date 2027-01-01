// What the country grows and who watches it, away from any settlement.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {beatAlong} from './beat.ts'
import type {Biome, Stone} from './biome.ts'
import type {Encounter} from './encounter.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {SpawnPoint} from './land.ts'
import {forRange, larger, smaller} from './math.ts'
import type {Flat, Spot, Two} from './math.ts'
import {Cut, makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import {feature} from './structures.ts'
import type {Feature} from './structures.ts'
import {AXES, FIELD, fieldKey, scatter} from './survey.ts'
import {Vec} from './vector.ts'
import type {Leg, Watershed} from './watershed.ts'
import {distanceToRoad} from './watershed.ts'

// The address of a field and what is known of it before anything stands there.
export type Plot = {readonly i: number; readonly j: number; readonly roads: readonly Leg[]; readonly seed: number}
// Whether a circle is free to build on.
export type Free = (x: number, z: number, r: number) => boolean

// Whether all of it stands that far inside the field.
export function isWhole(plot: Plot, solid: Solid, rim: number) {
	return (
		smaller(solid.x0 - plot.i * FIELD, solid.z0 - plot.j * FIELD) >= rim &&
		larger(solid.x1 - plot.i * FIELD, solid.z1 - plot.j * FIELD) <= FIELD - rim
	)
}

// Whether any of it stands nearer the middle of a road than that, or of a bridge.
export function isAcross(plot: Plot, solid: Solid, near: Two) {
	const cut = new Cut()
	const y: number = solid.centre.y
	return Array.some(plot.roads, leg =>
		cut.through(
			solid,
			new Vec(leg.x, y, leg.z),
			new Vec(leg.x + leg.dx, y, leg.z + leg.dz),
			near[Option.isSome(leg.spans) ? 1 : 0]
		)
	)
}

export function isClearOf(list: readonly Feature[], x: number, z: number, r: number) {
	return Array.every(list, item => {
		const reach = r + item.solid.far
		return Math.abs(item.solid.centre.x - x) > reach || Math.abs(item.solid.centre.z - z) > reach
	})
}

function dryBank(land: Watershed, u: number, v: number) {
	return (
		land.read(u, v, 'bed') >= land.read(u, v, 'water') + 0.48 &&
		Array.every(AXES, pair => {
			const xx = u + 1.35 * pair[0]
			const zz = v + 1.35 * pair[1]
			return land.read(xx, zz, 'bed') >= land.read(xx, zz, 'water') + 0.18
		})
	)
}

// One spot of ground and the dice thrown for it.
type Patch = Spot & {
	readonly grove: number
	readonly own: number
	readonly roll: number
	readonly seed: number
	readonly snow: number
}

function stone(kind: Stone, spot: Patch) {
	const hx = kind.half.x[0] + spot.own * kind.half.x[1]
	const hz = kind.half.z[0] + (kind.matched ? spot.seed : spot.own) * kind.half.z[1]
	const rise = kind.rise[0] + spot.own * (kind.rise[1] + kind.snowRise * spot.snow)
	const solid = makeBox({
		a: spot.own * 3,
		hx,
		hz,
		name: kind.name,
		x: spot.x,
		y0: spot.y - 2,
		y1: spot.y + smaller(larger(hx, hz) * 0.88, rise),
		z: spot.z
	})
	return feature(solid, spot.own)
}

function tree(trees: Biome['trees'], spot: Patch) {
	const wood = spot.y > trees.line[0] + spot.grove * trees.line[1] ? trees.high : trees.low
	const roll = (spot.own * 3.7 + spot.grove * 1.3) % 1
	return pipe(
		wood.trees,
		Array.findFirst(one => roll < one.upTo),
		Option.map(one => {
			const trunk = makePost({
				name: one.name,
				r: 0.14 + spot.own * 0.26,
				x: spot.x,
				y0: Number.decrement(spot.y),
				y1: spot.y + (wood.height[0] + spot.own * wood.height[1]),
				z: spot.z
			})
			return feature(trunk, spot.own)
		})
	)
}

// Do not survey four more triangles until the roll actually calls for a tree or stone.
function slopeAt(land: Watershed, spot: Flat) {
	return (
		exactHypot(
			land.read(spot.x + 1.5, spot.z, 'bed') - land.read(spot.x - 1.5, spot.z, 'bed'),
			land.read(spot.x, spot.z + 1.5, 'bed') - land.read(spot.x, spot.z - 1.5, 'bed')
		) / 3
	)
}

// Trees only on dry banks: none in the water, on a sheer cliff or beside a fall.
function takesTree(land: Watershed, chance: Biome['trees']['chance'], spot: Patch) {
	const fall = land.gorgeAt(spot.x, spot.z)
	return (
		spot.roll <= chance.anywhere + spot.grove * chance.grove - spot.snow * chance.snow &&
		slopeAt(land, spot) <= 0.46 &&
		(Predicate.isUndefined(fall) || exactHypot(fall.x - spot.x, fall.z - spot.z) >= 10) &&
		dryBank(land, spot.x, spot.z)
	)
}

function grown(land: Watershed, spot: Patch) {
	const deep = land.read(spot.x, spot.z, 'water') - spot.y
	if (deep >= 0.56) return Option.none<Feature>()
	const wet = deep > -0.16
	const biome = land.biomeAt(spot.x, spot.z)
	const kind = biome.stones[wet ? 'shore' : 'dry']
	if (spot.roll < kind.chance[0] + spot.snow * kind.chance[1]) {
		return slopeAt(land, spot) <= kind.slope ? Option.some(stone(kind, spot)) : Option.none<Feature>()
	}
	return !wet && takesTree(land, biome.trees.chance, spot) ? tree(biome.trees, spot) : Option.none<Feature>()
}

// Trees and stones, each clear of the road, of what `isFree` keeps and of those before it.
export function growth(land: Watershed, plot: Plot, isFree: Free) {
	const found = Array.empty<Feature>()
	function dice(k: number) {
		return scatter(plot.i, plot.j, land.seed + k)
	}
	forRange(0, 36, k => {
		const x = plot.i * FIELD + 2.6 + (k % 6) * 5.9 + dice(k + 120) * 4.5
		const z = plot.j * FIELD + 2.6 + Math.floor(k / 6) * 5.9 + dice(k + 170) * 4.5
		if (distanceToRoad(plot.roads, x, z) < 3.6 || !isFree(x, z, 2.1) || !isClearOf(found, x, z, 2.1)) return
		Option.map(
			grown(land, {
				grove: land.read(x, z, 'grove'),
				own: dice(k + 270),
				roll: dice(k + 220),
				seed: plot.seed,
				snow: land.read(x, z, 'snow'),
				x,
				y: land.read(x, z, 'bed'),
				z
			}),
			item => {
				// A body fits between two stones.
				if (isClearOf(found, x, z, item.solid.far + 1.4)) found[found.length] = item
			}
		)
	})
	return found
}

// The marker beside a sentry: the `k`th place for it, unless in the road or over a bank.
function marker(land: Watershed, plot: Plot, post: Flat, k: number) {
	const yaw = plot.seed * 6.28 + (k * Math.PI) / 6
	const radius = k < 12 ? 3.7 : 2.9
	const x = post.x + radius * exactCos(yaw)
	const z = post.z + radius * exactSin(yaw)
	if (distanceToRoad(plot.roads, x, z) < 3.15 || !land.clear(x, z, 1.3)) return Option.none()
	const y = land.read(x, z, 'bed')
	return pipe(
		makeBox({a: yaw, hx: 1.04, hz: 1.04, name: 'stele', x, y0: y - 0.38, y1: y + 6.6 + plot.seed * 4.4, z}),
		Option.liftPredicate(solid =>
			Array.every(solid.outline, p => {
				const bed = land.read(p.x, p.z, 'bed')
				return bed >= solid.y0 && bed > land.read(p.x, p.z, 'water') + 0.15
			})
		),
		Option.map(solid => ({solid, yaw}))
	)
}

// One of those who live there, alone on watch.
export function sentry(land: Watershed, plot: {readonly i: number; readonly j: number}, at: SpawnPoint): Encounter {
	const folk = land.biomeAt(at.x, at.z).folk
	return {
		arena: Option.none(),
		at,
		beat: [],
		clear: 8,
		height: Infinity,
		key: fieldKey(plot.i, plot.j),
		population: [folk[Math.floor(scatter(plot.i, plot.j, land.seed + 4) * folk.length)] ?? folk[0]],
		radius: 14,
		site: Option.none(),
		wakes: 26
	}
}

// Two or three of them, walking the road that runs past a sentry's post. None where it lies too far off.
export function patrol(plot: Plot, post: Encounter, off: number) {
	return Option.map(
		beatAlong(plot.roads, post.at, {off, side: 18}),
		beat =>
			({
				...post,
				at: {...beat.at, yaw: post.at.yaw},
				beat: beat.path,
				population: [post.population[0], ...Array.makeBy(plot.seed < 0.3 ? 2 : 1, () => post.population[0])],
				radius: 22,
				wakes: 34
			}) satisfies Encounter
	)
}

// A sentry and its marker are one encounter.
export function watchpost(land: Watershed, plot: Plot, isFree: Free) {
	const shelf = Option.getOrUndefined(land.stations.of(plot.i, plot.j))
	if (Predicate.isUndefined(shelf)) return Option.none()
	// A later pass may have cut through the chosen shelf. Try its
	// shoulders on the final bed before abandoning this stretch.
	return Array.findFirst(Array.range(0, 20), nth => {
		const post =
			nth === 0
				? shelf
				: {
						x: plot.i * FIELD + 10 + scatter(plot.i, plot.j, land.seed + 370 + nth) * 20,
						z: plot.j * FIELD + 10 + scatter(plot.i, plot.j, land.seed + 410 + nth) * 20
					}
		if (!isFree(post.x, post.z, 3) || !land.clear(post.x, post.z, 1.4)) return Option.none()
		return pipe(
			Array.range(0, 23),
			Array.findFirst(k =>
				Option.filter(marker(land, plot, post, k), found => isFree(found.solid.centre.x, found.solid.centre.z, 1.6))
			),
			Option.map(found => ({
				feature: feature(found.solid, plot.seed),
				fight: sentry(land, plot, {x: post.x, y: land.read(post.x, post.z, 'bed'), yaw: found.yaw, z: post.z})
			}))
		)
	})
}

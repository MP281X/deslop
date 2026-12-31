// The quarry and walker share the packed convex rims. Each bed is a
// separate solid: undercuts stay open and each exposed cap takes a foot.
import {Array, Number, Option, Predicate, Schema} from 'effect'

import beds from './beds.json' with {type: 'json'}
import type {Feature} from './country.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import {forRange, larger, smaller} from './math.ts'
import {Cut, Solid, Way} from './solid.ts'
import {FIELD, noise, PITCH, scatter} from './survey.ts'
import {Vec} from './vector.ts'
import type {Leg, Watershed} from './watershed.ts'
import {distanceToRoad} from './watershed.ts'

export const BEDS = Schema.Literals(['buttress', 'strata', 'cantilever', 'talus'])
type Bed = typeof BEDS.Type
// tan(32°)
const GRADE = 0.6248693519093275
const NORMAL = new Vec(0, 1, 0)

function stone(name: Bed, centre: Vec, half: Vec, front: Vec) {
	const right = new Vec(front.z, 0, -front.x)
	return new Solid({
		axes: [right, NORMAL, front],
		centre,
		half,
		moves: false,
		name,
		prop: false,
		radius: 0,
		rim: Array.map(beds[name], pair =>
			new Vec().sum(centre, right, ((pair[0] ?? 0) * half.x) / 512).add(front, ((pair[1] ?? 0) * half.z) / 512)
		),
		stand: true
	})
}

// Beds of two thicknesses in turn, dipping a little across the country.
function bedding(land: Watershed, x: number, z: number, y: number) {
	const dip = 5 * noise(x, z, 210, land.seed + 823)
	const pair = Math.floor((y - dip) / 3.4)
	const rest = y - dip - pair * 3.4
	const lie = rest > 2.75 ? 3.4 : 2.1
	return dip + pair * 3.4 + (rest < 1.05 ? 0 : lie)
}

export type Plot = {
	readonly i: number
	readonly j: number
	readonly reserved: (x: number, z: number, r: number) => boolean
	readonly roads: readonly Leg[]
}
export function escarpment(land: Watershed, plot: Plot) {
	const pieces = Array.empty<Feature>()
	const cut = new Cut()
	const from = new Vec()
	const to = new Vec()
	const x0 = plot.i * FIELD
	const z0 = plot.j * FIELD
	// Search on the shared lattice, including the break in grade on
	// either side of a terrace. Fit each course inside its owning field.
	forRange(0, 25, k => {
		const i = plot.i * 5 + (k % 5)
		const j = plot.j * 5 + Math.floor(k / 5)
		const seed = scatter(i, j, land.seed + 811)
		const turn = scatter(i, j, land.seed + 812)
		// If the grid centre falls on a road, water or the flat top,
		// search the four shoulders for the actual exposed face.
		const found = Option.getOrUndefined(
			Array.findFirst(
				[
					[0, 0],
					[0, 3],
					[0, -3],
					[-3, 0],
					[3, 0]
				] as const,
				shift => {
					const a = i * 10 + 5 + shift[0]
					const b = j * 10 + 5 + shift[1]
					const x = a * PITCH
					const z = b * PITCH
					const p = land.node(a, b)
					if (p.bed < p.water + 1.8 || p.fall > 0 || larger(Math.abs(x), Math.abs(z)) < 32) return Option.none()
					const dx = land.node(a - 2, b).bed - land.node(a + 2, b).bed
					const dz = land.node(a, b - 2).bed - land.node(a, b + 2).bed
					const rise = exactHypot(dx, dz)
					if (rise < 3.2 * GRADE || plot.reserved(x, z, 1.1)) return Option.none()
					const room = distanceToRoad(plot.roads, x, z) - 1.48
					if (room < 1) return Option.none()
					return Option.some({out: new Vec(dx / rise, 0, dz / rise), p, rise: rise * 1.5, room, x, z})
				}
			)
		)
		if (Predicate.isUndefined(found)) return
		const face = found
		const height = smaller(15, face.rise * 0.89 + 1.25)
		const reach = smaller(face.room * 0.85, smaller(3.35, 1.8 + face.rise * 0.16))
		const foot = face.p.bed - height * 0.63
		// Neighbours break along the same beds, so that ledges run on from one block to the next.
		const cap = bedding(land, face.x, face.z, face.p.bed + height * 0.37) + seed * 0.09
		const split = smaller(cap - 0.7, bedding(land, face.x, face.z, cap - height * 0.27)) - turn * 0.07
		const angle = (turn - 0.5) * 0.3
		const front = new Vec(
			face.out.x * exactCos(angle) - face.out.z * exactSin(angle),
			0,
			face.out.z * exactCos(angle) + face.out.x * exactSin(angle)
		)
		function layer(name: Bed, lo: number, hi: number, width: number, depth: number, shift: readonly [number, number]) {
			const offset = shift[0] * smaller(1, face.room * 0.26)
			const side = shift[1] * smaller(1, face.room * 0.26)
			const u = face.x + offset * face.out.x + side * face.out.z
			const v = face.z + offset * face.out.z - side * face.out.x
			if (u <= x0 || u >= x0 + FIELD || v <= z0 || v >= z0 + FIELD) return false
			const centre = new Vec(u, (lo + hi) * 0.5, v)
			const half = new Vec(width, (hi - lo) * 0.5, depth)
			const rock = stone(name, centre, half, front)
			const extent = larger(larger(x0 - rock.x0, rock.x1 - x0 - FIELD), larger(z0 - rock.z0, rock.z1 - z0 - FIELD))
			if (extent > 0) {
				const ratio = 1 - extent / (extent + smaller(20 - Math.abs(u - x0 - 20), 20 - Math.abs(v - z0 - 20)))
				if (ratio < 0.35) return false
				half.x *= ratio
				half.z *= ratio
			}
			const solid = extent > 0 ? stone(name, centre, half, front) : rock
			if (plot.reserved(u, v, solid.far)) return false
			if (
				Array.some(plot.roads, leg =>
					cut.through(solid, from.put(leg.x, centre.y, leg.z), to.put(leg.x + leg.dx, centre.y, leg.z + leg.dz), 1.55)
				)
			) {
				return false
			}
			if (
				!Array.every(
					solid.outline,
					corner => land.read(corner.x, corner.z, 'bed') > land.read(corner.x, corner.z, 'water') + 1.55
				)
			) {
				return false
			}
			pieces[pieces.length] = {ring: Option.none(), seed, solid}
			return true
		}
		// A full block may straddle a ford or road even though its pivot
		// is dry. Split a narrower course there rather than leaving a
		// smooth shoulder. Keep the cap keyed into the same foundation.
		const scale = Option.getOrUndefined(
			Array.findFirst([1, 0.64, 0.4], size =>
				layer('buttress', foot, split, (5 + turn) * size, reach * 0.72 * size, [0, 0])
			)
		)
		if (Predicate.isUndefined(scale)) return
		layer('strata', foot + height * 0.23, split + 0.08, (3.6 + seed) * scale, reach * 0.64 * scale, [
			0.82 * scale,
			(turn * 2.9 - 1.45) * scale
		])
		layer('cantilever', split - 0.12, cap, (5 + seed) * scale, reach * scale, [
			0.62 * scale,
			(seed - 0.5) * 1.3 * scale
		])
		const toe = new Vec(face.x, 0, face.z).add(face.out, 2.45 * smaller(1, face.room * 0.26))
		const base = land.read(toe.x, toe.z, 'bed')
		if (base > face.p.water + 0.4 && base < Number.decrement(split)) {
			layer('talus', base - 1.2, base + 0.5 + turn, 1.35 + seed, 1.08, [2.45, 0])
		}
	})
	return pieces
}

// The hook takes the stone face itself, below the lip. Only offer a
// landing when there is headroom above the corresponding walkable top.
export function cliffRing(land: Watershed, pieces: readonly Feature[], walls: readonly Solid[]) {
	const way = new Way()
	const cut = new Cut()
	return Array.findFirst(pieces, item => {
		if (item.solid.name !== 'cantilever' || item.solid.half.z < 1.6) return Option.none<IronRing>()
		const out = item.solid.axes[2]
		const to = new Vec().sum(item.solid.centre, out, 0.37 * item.solid.half.z)
		to.y = item.solid.y1
		const at = gripOn(item.solid, out)
		const approach = new Vec().sum(at, out, 3.8)
		if (land.read(approach.x, approach.z, 'bed') >= at.y || !land.clears(at, approach, 0)) return Option.none()
		if (
			item.solid.away(to.x, to.z, way).d > -0.55 ||
			land.read(to.x, to.z, 'bed') > to.y - 0.2 ||
			land.read(at.x, at.z, 'bed') >= at.y ||
			!land.clears(to, at, 0)
		) {
			return Option.none()
		}
		if (
			Array.some(
				walls,
				wall =>
					wall.y1 > to.y + 0.01 &&
					wall.y0 < to.y + 2.2 &&
					(wall.beside(to.x, to.z, 0.55) || wall.beside(at.x, at.z, 0.45) || cut.through(wall, at, approach, 0.22))
			)
		) {
			return Option.none()
		}
		return Option.some({at, out, to})
	})
}

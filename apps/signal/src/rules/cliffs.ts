// The quarry and walker share the packed convex rims. Each bed is a
// separate solid: undercuts stay open and each exposed cap takes a foot.
import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import beds from './beds.json' with {type: 'json'}
import {Lie, leanOf, windOf} from './blackcomb.ts'
import type {Heading} from './blackcomb.ts'
import {climateAt} from './climate.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import {forRange, larger, smaller, smooth} from './math.ts'
import type {Two} from './math.ts'
import {Cut, Solid, Way} from './solid.ts'
import {STRUCTURES, structureOf} from './structures.ts'
import type {Feature} from './structures.ts'
import {FIELD, noise, PITCH, scatter} from './survey.ts'
import {UP, Vec} from './vector.ts'
import type {Watershed} from './watershed.ts'
import {distanceToRoad} from './watershed.ts'
import {isAcross, isWhole} from './wilds.ts'
import type {Free, Plot} from './wilds.ts'

// tan(32°)
const GRADE = 0.6248693519093275
// Wide enough for a body to pass between two stones.
const CLEFT = 1.4

type Bed = typeof Bed.Type
const Bed = Schema.Literals(['buttress', 'cantilever', 'comb', 'fin', 'scree', 'shard', 'strata', 'talus'])

type Block = {readonly front: Vec; readonly half: Vec; readonly seed: number}

function stone(name: Bed, centre: Vec, half: Vec, front: Vec) {
	const right = new Vec(front.z, 0, -front.x)
	return new Solid({
		axes: [right, UP, front],
		centre,
		half,
		name,
		radius: 0,
		rim: Array.map(beds[name], pair =>
			new Vec().sum(centre, right, ((pair[0] ?? 0) * half.x) / 512).add(front, ((pair[1] ?? 0) * half.z) / 512)
		),
		stand: STRUCTURES[name].tread !== 'none'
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

// Twenty-five cells of eight metres to a field.
function eachCell(plot: Plot, visit: (i: number, j: number) => void) {
	forRange(0, 25, k => {
		visit(plot.i * 5 + (k % 5), plot.j * 5 + Math.floor(k / 5))
	})
}
type Seat = (name: Bed, centre: Vec, one: Block) => boolean
type Stand = (name: Bed, at: Heading, half: Heading, over: number) => void
// A crowd of blades, the tallest in the middle or at one end, each a step along the lean. Three where it stands alone.
function crowd(
	stand: Stand,
	at: Heading,
	cell: Heading & {readonly alone: boolean; readonly seed: number},
	size: number
) {
	if (size < 0.06) return
	const seed: number = cell.seed
	const lean = leanOf(seed)
	const tall = 1.3 + 4.6 * size * (0.4 + 0.6 * scatter(cell.x, cell.z, seed + 943))
	forRange(0, size > 0.3 && !cell.alone ? 5 : 3, n => {
		const part = scatter(cell.x * 5 + n, cell.z, seed + 946)
		const along = (n - 1.6) * (0.45 + 0.6 * size) + 0.7 * part
		const across = (scatter(cell.x * 5 + n, cell.z, seed + 947) - 0.6) * 1.1
		const spot = {x: at.x + along * lean.x + across * lean.z, z: at.z + along * lean.z - across * lean.x}
		const long = n === 3
		const lesser = n === 1 ? 1 : 0.2 + 0.7 * part * part
		const share = long ? 0.4 : lesser
		stand(
			n % 2 === 0 ? 'shard' : 'fin',
			spot,
			{x: 0.38 + 0.3 * part + (long ? 0.3 : 0), z: long ? 2.4 + 2.6 * size : 0.7 + 1.1 * part},
			tall * share
		)
	})
}
type Dice = {readonly other: number; readonly roll: number; readonly third: number}
// What sticks out of the wall itself, or lies at its foot.
function litter(stand: Stand, at: Heading, height: number, dice: Dice & {readonly thick: number}) {
	if (height > 0.45 && dice.thick + 0.9 * dice.third > 0.2) {
		stand('shard', at, {x: 0.5 + 0.6 * dice.roll, z: 1 + 1.6 * dice.other}, 1.2 + 2.6 * dice.third * dice.roll)
	} else if (height > 0.12 && dice.third > 0.72) {
		stand(
			'scree',
			at,
			{x: 0.45 + 0.9 * dice.roll * dice.roll, z: 0.7 + 1.2 * dice.other * dice.roll},
			0.25 + 0.8 * dice.roll * dice.third
		)
	}
}

// Slate stands on edge and leans one way over a whole country: long fins on the windward lip in uneven crowds, ribs down
// the wall, splinters at its foot. The path behind the crest stays open.
function slate(land: Watershed, plot: Plot, seat: Seat) {
	if (climateAt((plot.i + 0.5) * FIELD, (plot.j + 0.5) * FIELD, land.seed).comb <= 0) return
	const lie = new Lie()
	const seed = land.seed
	const lean = leanOf(seed)
	const front = new Vec(lean.x, 0, lean.z)
	const wind = windOf(seed)
	const stood = Array.empty<Solid>()
	const way = new Way()
	function stand(name: Bed, at: Heading, half: Heading, over: number) {
		const y = land.read(at.x, at.z, 'bed')
		const low = Array.reduce(
			stone(name, new Vec(at.x, y, at.z), new Vec(half.x, 0, half.z), front).outline,
			y,
			(least, corner) => smaller(least, land.read(corner.x, corner.z, 'bed'))
		)
		// On a steep wall a blade would hang in the air like a wedge.
		if (y - low > 1.5) return
		// Rooted below its lowest corner.
		const foot = low - 1.2
		const size = new Vec(half.x, (y + over - foot) / 2, half.z)
		// Two blades grow into one another or leave room to pass, never a cleft to be caught in.
		const place = new Vec(at.x, foot + size.y, at.z)
		const blade = stone(name, place, size, front)
		// Whole in its own field: cut down at the border it would leave such a cleft beside it.
		if (
			!isWhole(plot, blade, 0) ||
			Array.some(stood, other => {
				if (exactHypot(other.centre.x - at.x, other.centre.z - at.z) > other.far + blade.far + CLEFT) return false
				const near = Array.reduce(blade.outline, Infinity, (least, edge) =>
					smaller(least, other.away(edge.x, edge.z, way).d)
				)
				const gap = larger(
					0,
					Array.reduce(other.outline, near, (least, edge) => smaller(least, blade.away(edge.x, edge.z, way).d))
				)
				return gap > 0 && gap < CLEFT
			})
		) {
			return
		}
		if (seat(name, place, {front, half: size, seed: scatter(plot.i, Math.floor(at.x * 8), seed + 945)})) {
			stood[stood.length] = blade
		}
	}
	eachCell(plot, (i, j) => {
		const roll = scatter(i, j, seed + 941)
		const other = scatter(i, j, seed + 942)
		const third = scatter(i, j, seed + 943)
		const at = {x: (i + 0.15 + 0.7 * roll) * 8, z: (j + 0.15 + 0.7 * other) * 8}
		if (climateAt(at.x, at.z, seed).comb <= 0.5) return
		lie.find(at.x, at.z, seed)
		const far = Option.match(land.cirqueAt(at.x, at.z), {
			onNone: () => Infinity,
			onSome: bowl => exactHypot(at.x - bowl.at.x, at.z - bowl.at.z)
		})
		if (far < 34) {
			if (far < 22) return
			// Ribs hold the wall of the bowl.
			if (third > 0.3) {
				stand('comb', at, {x: 0.5 + 0.5 * roll, z: 1.6 + 1.8 * other}, 0.4 + 2.4 * third * roll)
			}
			return
		}
		if (lie.gate > 0.3 || lie.behind > 7) {
			// Out of the snow behind a ridge and beside the ways through it a crowd breaks here and there.
			const lone = noise(at.x, at.z, 37, seed + 948) + 0.9 * (third - 0.5)
			crowd(stand, at, {alone: true, seed, x: i, z: j}, smooth(lone, 0.14, 0.56))
			return
		}
		const thick = noise(lie.along, lie.nth * 53, 31, seed + 944)
		if (lie.behind > -5.5) {
			// Shifted onto the lip.
			const shift = -2.8 - lie.behind
			crowd(
				stand,
				{x: at.x + shift * wind.x, z: at.z + shift * wind.z},
				{alone: false, seed, x: i, z: j},
				smooth(thick + 0.5 * (third - 0.5), -0.25, 0.75)
			)
			return
		}
		litter(stand, at, lie.share / lie.crest, {other, roll, thick, third})
	})
}

// Dry all round, and off the roads.
function fits(land: Watershed, plot: Plot, rock: Solid) {
	return (
		Array.every(rock.outline, at => land.read(at.x, at.z, 'bed') > land.read(at.x, at.z, 'water') + 1.55) &&
		!isAcross(plot, rock, [1.55, 1.55])
	)
}

export function escarpment(land: Watershed, plot: Plot, isFree: Free) {
	// The three fins of a bowl stand where its own survey put them.
	const pieces: Feature[] = pipe(
		Option.toArray(land.cirqueAt(plot.i * FIELD + 20, plot.j * FIELD + 20)),
		Array.flatMap(Struct.get('fins')),
		Array.filter(fin => Math.floor(fin.x / FIELD) === plot.i && Math.floor(fin.z / FIELD) === plot.j),
		Array.map(fin => ({
			ring: Option.none(),
			seed: 0.5,
			solid: stone(
				'fin',
				new Vec(fin.x, fin.y - fin.half.y, fin.z),
				new Vec(fin.half.x, fin.half.y, fin.half.z),
				new Vec(fin.lean.x, 0, fin.lean.z)
			)
		}))
	)
	const x0 = plot.i * FIELD
	const z0 = plot.j * FIELD
	// A stone keeps inside its field, off the roads and out of the water, or is not laid at all.
	function seat(name: Bed, centre: Vec, one: Block) {
		if (centre.x <= x0 || centre.x >= x0 + FIELD || centre.z <= z0 || centre.z >= z0 + FIELD) return false
		const fitted = new Vec(one.half.x, one.half.y, one.half.z)
		const rock = stone(name, centre, fitted, one.front)
		const extent = larger(larger(x0 - rock.x0, rock.x1 - x0 - FIELD), larger(z0 - rock.z0, rock.z1 - z0 - FIELD))
		if (extent > 0) {
			const ratio =
				1 - extent / (extent + smaller(20 - Math.abs(centre.x - x0 - 20), 20 - Math.abs(centre.z - z0 - 20)))
			if (ratio < 0.35) return false
			fitted.x = one.half.x * ratio
			fitted.z = one.half.z * ratio
		}
		const solid = extent > 0 ? stone(name, centre, fitted, one.front) : rock
		if (!isFree(centre.x, centre.z, solid.far) || !fits(land, plot, solid)) return false
		pieces[pieces.length] = {ring: Option.none(), seed: one.seed, solid}
		return true
	}
	slate(land, plot, seat)
	// Search on the shared lattice, including the break in grade on
	// either side of a terrace. Fit each course inside its owning field.
	eachCell(plot, (i, j) => {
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
					if (climateAt(x, z, land.seed).comb > 0.5) return Option.none()
					if (p.bed < p.water + 1.8 || p.fall > 0 || larger(Math.abs(x), Math.abs(z)) < 32) return Option.none()
					const dx = land.node(a - 2, b).bed - land.node(a + 2, b).bed
					const dz = land.node(a, b - 2).bed - land.node(a, b + 2).bed
					const rise = exactHypot(dx, dz)
					if (rise < 3.2 * GRADE || !isFree(x, z, 1.1)) return Option.none()
					const room = distanceToRoad(plot.roads, x, z) - 1.48
					if (room < 1) return Option.none()
					return Option.some({out: new Vec(dx / rise, 0, dz / rise), p, rise: rise * 1.5, room, x, z})
				}
			)
		)
		// Blocks work loose here and there. Everywhere else the bank itself shows its beds.
		if (Predicate.isUndefined(found) || noise(found.x, found.z, 52, land.seed + 821) + 0.5 * (turn - 0.5) < 0) return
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
		function layer(name: Bed, between: Two, size: Two, shift: Two) {
			const offset = shift[0] * smaller(1, face.room * 0.26)
			const side = shift[1] * smaller(1, face.room * 0.26)
			const u = face.x + offset * face.out.x + side * face.out.z
			const v = face.z + offset * face.out.z - side * face.out.x
			const half = new Vec(size[0], (between[1] - between[0]) * 0.5, size[1])
			return seat(name, new Vec(u, (between[0] + between[1]) * 0.5, v), {front, half, seed})
		}
		// A full block may straddle a ford or road even though its pivot
		// is dry. Split a narrower course there rather than leaving a
		// smooth shoulder. Keep the cap keyed into the same foundation.
		const scale = Option.getOrUndefined(
			Array.findFirst([1, 0.64, 0.4], size =>
				layer('buttress', [foot, split], [(5 + turn) * size, reach * 0.72 * size], [-0.8, 0])
			)
		)
		if (Predicate.isUndefined(scale)) return
		layer(
			'strata',
			[foot + height * 0.23, split + 0.08],
			[(3.6 + seed) * scale, reach * 0.64 * scale],
			[-0.1, (turn * 2.9 - 1.45) * scale]
		)
		layer('cantilever', [split - 0.12, cap], [(5 + seed) * scale, reach * scale], [-0.35, (seed - 0.5) * 1.3 * scale])
		const toe = new Vec(face.x, 0, face.z).add(face.out, 2.45 * smaller(1, face.room * 0.26))
		const base = land.read(toe.x, toe.z, 'bed')
		if (base > face.p.water + 0.4 && base < Number.decrement(split)) {
			layer('talus', [base - 1.2, base + 0.5 + turn], [1.35 + seed, 1.08], [2.45, 0])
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
		if (structureOf(item.solid).hook !== 'lip' || item.solid.half.z < 1.6) return Option.none<IronRing>()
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

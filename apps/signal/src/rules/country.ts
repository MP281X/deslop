import {Array, Number, Option, Predicate, pipe} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Encounter, Land, SpawnPoint} from './land.ts'
import {forRange, larger, smaller, smooth} from './math.ts'
import {Solid, makeBox, makePost} from './solid.ts'
import {Vec} from './vector.ts'
import {basin, FIELD, scatter, Watershed, WORLD_SEED} from './watershed.ts'

const AXES = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1]
] as const

export type Feature = {
	readonly pier: Option.Option<{readonly angle: number; readonly clearance: number; readonly lantern: boolean}>
	readonly seed: number
	readonly solid: Solid
}
type Field = {
	readonly features: readonly Feature[]
	readonly fight: Option.Option<Encounter>
	readonly i: number
	readonly j: number
}
function clear(land: Watershed, x: number, z: number, r: number) {
	const y = land.read(x, z, 'bed')
	return (
		y > land.read(x, z, 'water') + 0.2 &&
		Array.every(AXES, pair => {
			const [a, b] = pair
			const xx = x + r * a
			const zz = z + r * b
			const h = land.read(xx, zz, 'bed')
			return Math.abs(h - y) < r * 0.32 && h > land.read(xx, zz, 'water') + 0.1
		})
	)
}

// A bank may rise across a tread even when its centre is clear.
// Check the full plank, including its rotated ends, against both surfaces.
function deckLevel(
	land: Watershed,
	x: number,
	z: number,
	cos: number,
	sin: number,
	plank: {readonly half: number; readonly width: number}
) {
	const high = {y: -Infinity}
	for (const along of [-plank.half, 0, plank.half]) {
		forRange(-5, 6, k => {
			const side = (k * plank.width) / 5
			const u = x + along * cos - side * sin
			const v = z + along * sin + side * cos
			high.y = larger(high.y, larger(land.read(u, v, 'bed'), land.read(u, v, 'water')))
		})
	}
	return high.y + 0.09
}

// Look outwards from a channel until both abutments can bear weight.
// Each timber is a real tread, including the two approach steps.
function crossing(land: Watershed, x: number, z: number, seed: number) {
	const bed = land.read(x, z, 'bed')
	const water = land.read(x, z, 'water')
	if (water <= bed + 0.21 || water - bed > 1.8) return []
	return pipe(
		Array.range(0, 5),
		Array.findFirst(k => {
			const a = ((seed + k) * Math.PI) / 6
			const cos = exactCos(a)
			const sin = exactSin(a)
			function bank(sign: number) {
				return Option.getOrUndefined(
					Array.findFirst(Array.range(3, 10), r => {
						const u = x + sign * cos * r
						const v = z + sign * sin * r
						return clear(land, u, v, 0.84) && Math.abs(land.read(u, v, 'bed') - water) < 1.6
					})
				)
			}
			const left = bank(-1)
			const right = bank(1)
			if (Predicate.isUndefined(left) || Predicate.isUndefined(right)) return Option.none()
			const length = left + right
			const n = Math.ceil(length / 0.42)
			const step = length / n
			const lo = land.read(x - left * cos, z - left * sin, 'bed')
			const hi = land.read(x + right * cos, z + right * sin, 'bed')
			const width = 0.94 + 0.54 * seed
			// A ridge crossing the stream can leave both abutments dry but
			// break the walkway between them. Try the next angle instead.
			const path = Array.makeBy(n, index => {
				const t = (index + 0.5) / n
				const mid = t * length - left
				const arc = lo + (hi - lo) * t + 0.09 + 4 * t * (1 - t) * (0.26 + 0.61 * seed)
				const u = x + cos * mid
				const v = z + sin * mid
				return {h: larger(arc, deckLevel(land, u, v, cos, sin, {half: step * 0.5 + 0.002, width})), u, v}
			})
			if (
				!Array.every(
					path,
					(point, index) =>
						Math.abs(point.h - (path[Number.decrement(index)]?.h ?? lo)) <= STEP_HEIGHT &&
						(index !== Number.decrement(n) || Math.abs(point.h - hi) <= STEP_HEIGHT) &&
						point.h > land.read(point.u, point.v, 'water')
				)
			) {
				return Option.none()
			}
			return Option.some(
				Array.flatMap(path, (point, index) => {
					const deck = {
						a,
						hx: step * 0.5 + 0.002,
						hz: width,
						name: seed < 0.24 ? 'causeway' : 'timber',
						x: point.u,
						y0: point.h - 0.19,
						y1: point.h,
						z: point.v
					}
					const tread = {pier: Option.none(), seed, solid: makeBox(deck)}
					if (seed < 0.24 || index % 5 !== 2) return [tread]
					const piers = Math.floor((n + 2) / 5)
					const pierOrder = Math.floor(index / 5)
					const lampA = Math.floor(piers * 0.34)
					const lampB = Number.max(Number.increment(lampA), Math.floor(piers * 0.66))
					const midPost = pierOrder === lampA || (piers >= 3 && pierOrder === lampB)
					return [
						tread,
						...Array.flatMap([-1, 1], side => {
							const across = tread.solid.axes[2]
							const offset = side * (width - 0.05)
							function joint(p: typeof point) {
								return new Vec(p.u, p.h + 0.765, p.v).add(across, offset)
							}
							const here = joint(point)
							const lampPost = midPost && side === 1
							const post = {
								pier: Option.some({angle: a, clearance: exactHypot(step * 2.5, 0.05), lantern: lampPost}),
								seed: lampPost ? 0.92 : 0.18,
								solid: makePost({
									name: 'pier',
									r: 0.083,
									x: here.x,
									y0: land.read(here.x, here.z, 'bed') - 0.3,
									y1: point.h + 0.91,
									z: here.z
								})
							}
							const next = path[index + 5]
							if (Predicate.isUndefined(next)) return [post]
							// One oriented timber between mortises. Body, blade, camera and paint share its axes.
							const there = joint(next)
							const along = new Vec().difference(there, here)
							const span = along.length()
							along.scale(1 / span)
							const rail = new Solid({
								axes: [along, new Vec().cross(across, along), across],
								centre: new Vec().between(here, there, 0.5),
								half: new Vec(span * 0.5, 0.055, 0.05),
								moves: false,
								name: 'rail',
								prop: false,
								radius: 0,
								stand: false
							})
							return [post, {pier: Option.none(), seed, solid: rail}]
						})
					]
				})
			)
		}),
		Option.getOrElse(() => Array.empty<Feature>())
	)
}

function slopeAt(land: Watershed, u: number, v: number) {
	return (
		exactHypot(
			land.read(u + 1.5, v, 'bed') - land.read(u - 1.5, v, 'bed'),
			land.read(u, v + 1.5, 'bed') - land.read(u, v - 1.5, 'bed')
		) / 3
	)
}

function dryBank(land: Watershed, u: number, v: number) {
	return (
		land.read(u, v, 'bed') >= land.read(u, v, 'water') + 0.48 &&
		Array.every(AXES, pair => {
			const [a, b] = pair
			const xx = u + 1.35 * a
			const zz = v + 1.35 * b
			return land.read(xx, zz, 'bed') >= land.read(xx, zz, 'water') + 0.18
		})
	)
}

function treeSpecies(grove: number, y: number, variant: number) {
	if (y > 30 + grove * 14) return 'pine'
	const roll = (variant * 3.7 + grove * 1.3) % 1
	if (roll < 0.36) return 'oak'
	if (roll < 0.68) return 'orchard'
	return 'birch'
}

function makeRock(
	spot: {readonly seed: number; readonly u: number; readonly v: number; readonly y: number},
	options: {readonly shore: boolean; readonly snow: number; readonly variant: number}
) {
	const hx = options.shore ? 0.62 + options.variant * 0.76 : 0.72 + options.variant * 0.96
	const hz = options.shore ? 0.54 + options.variant * 0.58 : 0.64 + spot.seed * 0.74
	const rawH = options.shore ? 0.3 + options.variant * 0.46 : 0.42 + options.variant * (0.76 + 0.48 * options.snow)
	// Keep broad grounded Miyazaki boulder proportions (never tall upright pointed monoliths).
	const h = smaller(larger(hx, hz) * 0.88, rawH)
	return {
		pier: Option.none(),
		seed: options.variant,
		solid: makeBox({
			a: options.variant * 3,
			hx,
			hz,
			name: 'outcrop',
			x: spot.u,
			y0: spot.y - 2,
			y1: spot.y + h,
			z: spot.v
		})
	}
}

function floraOrStone(
	land: Watershed,
	spot: {readonly seed: number; readonly u: number; readonly v: number},
	rolls: {readonly roll: number; readonly variant: number}
) {
	const y = land.read(spot.u, spot.v, 'bed')
	const wet = land.read(spot.u, spot.v, 'water')
	const grove = land.read(spot.u, spot.v, 'grove')
	const snow = land.read(spot.u, spot.v, 'snow')
	const slope = slopeAt(land, spot.u, spot.v)
	// Exposed irregular shoreline & shallow-water stones (A.png / B.png).
	if (wet > y - 0.16 && wet - y < 0.56) {
		if (slope <= 0.4 && rolls.roll < 0.24) {
			return Option.some(makeRock({...spot, y}, {shore: true, snow, variant: rolls.variant}))
		}
		return Option.none()
	}
	if (y < wet + 0.06) return Option.none()
	if (rolls.roll < 0.072 + snow * 0.077) {
		return slope <= 0.48
			? Option.some(makeRock({...spot, y}, {shore: false, snow, variant: rolls.variant}))
			: Option.none()
	}
	// Ground trees strictly on dry, non-steep banks (zero trees inside water or on sheer cliffs).
	if (rolls.roll > 0.21 + grove * 0.78 - snow * 0.48 || slope > 0.46 || !dryBank(land, spot.u, spot.v)) {
		return Option.none()
	}
	const treeHeight = y > 30 + grove * 14 ? 6 + rolls.variant * 7 : 3.3 + rolls.variant * 4
	return Option.some({
		pier: Option.none(),
		seed: rolls.variant,
		solid: makePost({
			name: treeSpecies(grove, y, rolls.variant),
			r: 0.14 + rolls.variant * 0.26,
			x: spot.u,
			y0: Number.decrement(y),
			y1: y + treeHeight,
			z: spot.v
		})
	})
}

function field(land: Watershed, i: number, j: number) {
	const seed = scatter(i, j, land.seed)
	const x = i * FIELD
	const z = j * FIELD

	function pick(k: number) {
		return scatter(i, j, land.seed + k)
	}
	const bridges =
		seed < 0.7
			? pipe(
					Array.range(0, 21),
					Array.findFirst(k => {
						const u = x + 12 + 16 * pick(k + 10)
						const v = z + 12 + 16 * pick(k + 40)
						if (larger(Math.abs(u), Math.abs(v)) < 40) return Option.none()
						const deck = crossing(land, u, v, seed)
						return Array.isArrayNonEmpty(deck) ? Option.some(deck) : Option.none()
					}),
					Option.getOrElse(() => Array.empty<Feature>())
				)
			: Array.empty<Feature>()
	function freeOf(list: readonly Feature[], u: number, v: number, r: number) {
		return (
			larger(Math.abs(u), Math.abs(v)) > 29 &&
			Array.every(list, f => {
				// Reserve half a bay at each post, including the approaches.
				// Tilting the rail between posts must not move nearby spawns.
				if (f.solid.name === 'rail') return true
				const reach = r + (Option.getOrUndefined(f.pier)?.clearance ?? f.solid.far)
				return Math.abs(f.solid.centre.x - u) > reach || Math.abs(f.solid.centre.z - v) > reach
			})
		)
	}
	const cx = x + 10 + pick(2) * 20
	const cz = z + 10 + pick(3) * 20
	const clearSite = freeOf(bridges, cx, cz, 5) && clear(land, cx, cz, 3.8)
	const fight =
		clearSite && pick(6) < 0.47
			? Option.some<Encounter>({
					at: {x: cx, y: land.read(cx, cz, 'bed'), yaw: 6.28 * seed, z: cz},
					kind: Math.floor(pick(4) * 4),
					radius: 14,
					sand: false,
					stays: true
				})
			: Option.none<Encounter>()
	const ruins =
		clearSite && pick(5) < 0.44
			? Array.map(Array.range(0, Math.floor(2 + seed * 6)), k => {
					const angle = seed * 6 + k * (0.42 + 0.18 * seed)
					const u = cx + 6 * exactCos(angle)
					const v = cz + 6 * exactSin(angle)
					const base = land.read(u, v, 'bed')
					const tall = seed > 0.43
					return {
						pier: Option.none(),
						seed: pick(80 + k),
						solid: makeBox({
							a: angle,
							hx: 0.47,
							hz: tall ? 0.51 : 1.04,
							name: tall ? 'column' : 'ruin',
							x: u,
							y0: base - 1.6,
							y1: base + 1.4 + pick(k + 90) * 5,
							z: v
						})
					}
				})
			: Array.empty<Feature>()
	const placed = [...bridges, ...ruins]
	forRange(0, 36, k => {
		const u = x + 2.6 + (k % 6) * 5.9 + pick(k + 120) * 4.5
		const v = z + 2.6 + Math.floor(k / 6) * 5.9 + pick(k + 170) * 4.5
		if (!freeOf(placed, u, v, 2.1) || (Option.isSome(fight) && (u - cx) ** 2 + (v - cz) ** 2 < 31)) return
		Option.map(floraOrStone(land, {seed, u, v}, {roll: pick(k + 220), variant: pick(k + 270)}), item => {
			placed[placed.length] = item
		})
	})
	return {
		features: Array.filter(
			placed,
			(item, index) => index < bridges.length || slopeAt(land, item.solid.centre.x, item.solid.centre.z) <= 0.48
		),
		fight,
		i,
		j
	}
}

export class Country {
	readonly map: Watershed
	private readonly fields: Field[] = []
	constructor(shore: (x: number, z: number) => number, seed = WORLD_SEED) {
		this.map = new Watershed(seed, shore)
	}
	field(i: number, j: number) {
		const key = ((Math.imul(i, 37) + j) % 1024) + 1024
		const found = this.fields[key]
		if (found?.i === i && found.j === j) return found
		const fresh = field(this.map, i, j)
		this.fields[key] = fresh
		return fresh
	}
	// Reserve 0 for the Doorman and 1 for an admin's free-roaming enemy.
	// The packed cell, not a resident array index, survives eviction and replay.
	watch(x: number, z: number, see: (fight: Encounter, key: number) => void) {
		const i = Math.floor((x - 30) / FIELD)
		const j = Math.floor((z - 30) / FIELD)
		forRange(i, Number.increment(Math.floor((x + 30) / FIELD)), a => {
			forRange(j, Number.increment(Math.floor((z + 30) / FIELD)), b => {
				Option.map(this.field(a, b).fight, fight => see(fight, (a + 33_554_432) * 67_108_864 + b + 33_554_432 + 2))
			})
		})
	}
	fight(key: number) {
		const i = Math.floor((key - 2) / 67_108_864)
		return Option.getOrUndefined(this.field(i - 33_554_432, key - 2 - i * 67_108_864 - 33_554_432).fight)
	}
	start(random: number, accept: (at: SpawnPoint) => boolean) {
		return Array.findFirst(Array.range(0, 127), k => {
			const x = (scatter(random, k, 17) - 0.5) * 4096
			const z = (scatter(random, k, 23) - 0.5) * 4096
			if (basin(x, z) || !clear(this.map, x, z, 2)) return Option.none()
			const spot = {
				x,
				y: this.map.read(x, z, 'bed'),
				yaw: exactAtan2(
					this.map.read(x - 2, z, 'bed') - this.map.read(x + 2, z, 'bed'),
					this.map.read(x, z - 2, 'bed') - this.map.read(x, z + 2, 'bed')
				),
				z
			}
			return accept(spot) ? Option.some(spot) : Option.none()
		})
	}
	land(lagoon: Land) {
		const ground: Land['ground'] = (x, z) => (basin(x, z) ? lagoon.ground(x, z) : this.map.read(x, z, 'bed'))

		return {
			...lagoon,
			country: Option.some(this),
			exposure: (x, z, y) => smooth(y, 2, 58) * (1 - smaller(0.65, larger(0, this.map.read(x, z, 'grove')))),
			floor: (x, z, y) => {
				if (basin(x, z)) return lagoon.floor(x, z, y)
				const base = ground(x, z)
				const ceiling = y + STEP_HEIGHT
				if (base > ceiling) return Infinity
				const best = {height: base}
				for (const item of this.field(Math.floor(x / FIELD), Math.floor(z / FIELD)).features) {
					if (item.solid.stand && item.solid.y1 <= ceiling && item.solid.y1 > best.height && item.solid.covers(x, z)) {
						best.height = item.solid.y1
					}
				}
				return best.height
			},
			ground,
			near: (x, z, r) => {
				const walls = larger(Math.abs(x), Math.abs(z)) < r + 26 ? [...lagoon.near(x, z, r)] : Array.empty<Solid>()
				forRange(Math.floor((x - r) / FIELD), Number.increment(Math.floor((x + r) / FIELD)), i => {
					forRange(Math.floor((z - r) / FIELD), Number.increment(Math.floor((z + r) / FIELD)), j => {
						for (const item of this.field(i, j).features) {
							if (item.solid.x0 < x + r && item.solid.x1 > x - r && item.solid.z0 < z + r && item.solid.z1 > z - r) {
								walls[walls.length] = item.solid
							}
						}
					})
				})
				return walls
			},
			surface: (x, z, y) => {
				if (basin(x, z) || y > ground(x, z) + 0.07) return 'stone'
				return y - this.map.read(x, z, 'water') < 0.7 ? 'sand' : 'earth'
			},
			water: (x, z) => (basin(x, z) ? 0 : this.map.read(x, z, 'water'))
		} satisfies Land
	}
}

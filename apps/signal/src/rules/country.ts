import {Array, Number, Option, Predicate, pipe} from 'effect'

import {exactAtan2, exactCos, exactSin} from './exact.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Encounter, Land, SpawnPoint} from './land.ts'
import {forRange, larger, smaller, smooth} from './math.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import {basin, FIELD, scatter, Watershed, WORLD_SEED} from './watershed.ts'

const AXES = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1]
] as const

type Feature = {readonly seed: number; readonly solid: Solid}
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
			return Option.some(
				Array.flatMap(Array.range(0, Number.decrement(n)), index => {
					const t = (index + 0.5) / n
					const mid = t * length - left
					const arc = lo + (hi - lo) * t + 0.09 + 4 * t * (1 - t) * (0.26 + 0.61 * seed)
					const u = x + cos * mid
					const v = z + sin * mid
					const h = larger(arc, land.read(u, v, 'bed') + 0.06)
					const deck = {
						a,
						hx: step * 0.5 + 0.002,
						hz: width,
						name: seed < 0.24 ? 'causeway' : 'timber',
						x: u,
						y0: h - 0.19,
						y1: h,
						z: v
					}
					const tread = {seed, solid: makeBox(deck)}
					if (seed < 0.24 || index % 5 !== 2) return [tread]
					const piers = Math.floor((n + 2) / 5)
					const pierOrder = Math.floor(index / 5)
					const lampA = Math.floor(piers * 0.34)
					const lampB = Number.max(Number.increment(lampA), Math.floor(piers * 0.66))
					const midPost = pierOrder === lampA || (piers >= 3 && pierOrder === lampB)
					return [
						tread,
						...Array.flatMap([-1, 1], side => {
							const px = u - side * sin * (width - 0.05)
							const pz = v + side * cos * (width - 0.05)
							const lampPost = midPost && side === 1
							return [
								{
									seed: lampPost ? 0.92 : 0.18,
									solid: makeBox({
										a,
										hx: 0.083,
										hz: 0.083,
										name: 'pier',
										x: px,
										y0: land.read(px, pz, 'bed') - 0.3,
										y1: h + (lampPost ? 2.15 : 0.91),
										z: pz
									})
								},
								{
									seed,
									solid: makeBox({
										...deck,
										hx: step * 2.5,
										hz: 0.05,
										name: 'rail',
										stand: false,
										x: px,
										y0: h + 0.71,
										y1: h + 0.82,
										z: pz
									})
								}
							]
						})
					]
				})
			)
		}),
		Option.getOrElse(() => Array.empty<Feature>())
	)
}

function makeStoneFeature(
	spot: {readonly seed: number; readonly u: number; readonly v: number; readonly y: number},
	options: {readonly snow: number; readonly stream: boolean; readonly variant: number}
) {
	const h = options.stream ? 0.45 + options.variant * 0.72 : 0.48 + options.variant * (1.15 + 1.55 * options.snow)
	const hx = options.stream ? 0.62 + options.variant * 0.75 : 0.88 + options.variant * 1.25
	const hz = options.stream ? 0.56 + 0.52 * spot.seed : 0.78 + 0.8 * spot.seed
	return Option.some({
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
	})
}

function makeTreeFeature(
	land: Watershed,
	spot: {readonly grove: number; readonly u: number; readonly v: number; readonly y: number},
	variant: number
) {
	if (
		Math.hypot(
			land.read(spot.u + 1.5, spot.v, 'bed') - land.read(spot.u - 1.5, spot.v, 'bed'),
			land.read(spot.u, spot.v + 1.5, 'bed') - land.read(spot.u, spot.v - 1.5, 'bed')
		) /
			3 >
		0.62
	) {
		return Option.none()
	}
	const pine = spot.y > 30 + spot.grove * 14
	const h = pine ? 6.8 + variant * 6.4 : 4.4 + variant * 4
	const broad = spot.grove > 0.32 ? 'orchard' : 'oak'
	return Option.some({
		seed: variant,
		solid: makePost({
			name: pine ? 'pine' : broad,
			r: 0.16 + variant * 0.24,
			x: spot.u,
			y0: Number.decrement(spot.y),
			y1: spot.y + h,
			z: spot.v
		})
	})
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
	if (y < wet + 0.06) {
		if (wet > y + 0.04 && wet - y < 0.95 && rolls.roll < 0.16) {
			return makeStoneFeature({...spot, y}, {snow, stream: true, variant: rolls.variant})
		}
		return Option.none()
	}
	if (rolls.roll < 0.072 + snow * 0.077) {
		return makeStoneFeature({...spot, y}, {snow, stream: false, variant: rolls.variant})
	}
	if (rolls.roll > 0.21 + grove * 0.78 - snow * 0.48) return Option.none()
	return makeTreeFeature(land, {grove, u: spot.u, v: spot.v, y}, rolls.variant)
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
			Array.every(
				list,
				f => Math.abs(f.solid.centre.x - u) > r + f.solid.far || Math.abs(f.solid.centre.z - v) > r + f.solid.far
			)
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
			? Array.makeBy(Math.floor(3 + seed * 6), k => {
					const angle = seed * 6 + k * (0.42 + 0.18 * seed)
					const u = cx + 6 * exactCos(angle)
					const v = cz + 6 * exactSin(angle)
					const base = land.read(u, v, 'bed')
					const tall = seed > 0.43
					return {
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
	const features = [...bridges, ...ruins]
	forRange(0, 36, k => {
		const u = x + 2.6 + (k % 6) * 5.9 + pick(k + 120) * 4.5
		const v = z + 2.6 + Math.floor(k / 6) * 5.9 + pick(k + 170) * 4.5
		if (!freeOf(features, u, v, 2.1) || (Option.isSome(fight) && (u - cx) ** 2 + (v - cz) ** 2 < 31)) return
		Option.map(floraOrStone(land, {seed, u, v}, {roll: pick(k + 220), variant: pick(k + 270)}), item => {
			features[features.length] = item
		})
	})
	return {features, fight, i, j}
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

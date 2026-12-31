// The infinite country: plans each field the first time somebody asks for it, and answers what is where.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {arenaKey} from './arenas.ts'
import type {ArenaName} from './arenas.ts'
import type {Encounter} from './encounter.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {planField} from './field.ts'
import type {Field} from './field.ts'
import {HIGHLANDS} from './highlands.ts'
import {FIELD_RINGS, STEP_HEIGHT} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {forRange, larger, smaller, smooth} from './math.ts'
import {CLOSE, Page} from './page.ts'
import {RING_SEARCH} from './passage.ts'
import {Cut} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'
import type {Site} from './watershed.ts'
import {basin, distanceToRoad, DISTRICT, FIELD, fieldAt, scatter, Watershed, WORLD_SEED} from './watershed.ts'

const AROUND = [
	[-1, -1],
	[-1, 0],
	[-1, 1],
	[0, -1],
	[0, 0],
	[0, 1],
	[1, -1],
	[1, 0],
	[1, 1]
] as const

function residue(i: number) {
	return ((i % 8) + 8) % 8
}

function addressedCell(value: number, index: number) {
	const low = Math.floor((value - RING_SEARCH) / FIELD)
	return low + residue(index - low)
}

// Where a field is kept. Another one may lie there: whoever reads checks whose it is.
function shelf(i: number, j: number) {
	return ((Math.imul(i, 37) + j) % 1024) + 1024
}

export class Country {
	readonly map: Watershed
	private readonly fields = Array.allocate<Field>(2048)
	private readonly pages = Array.allocate<Page>(2048)

	constructor(shore: (x: number, z: number) => number, seed = WORLD_SEED) {
		this.map = new Watershed(seed, shore, HIGHLANDS)
	}

	field(i: number, j: number) {
		const at = shelf(i, j)
		const known = this.fields[at]
		if (known?.i === i && known.j === j) return known
		const fresh = planField(this.map, i, j)
		this.fields[at] = fresh
		return fresh
	}

	// Nothing reaches further than into the next field.
	private page(i: number, j: number) {
		const at = shelf(i, j)
		const known = this.pages[at]
		if (known?.i === i && known.j === j) return known
		const around = Array.flatMap(AROUND, pair => {
			const next = this.field(i + pair[0], j + pair[1])
			return Array.map(next.walls, solid => ({i: next.i, j: next.j, solid}))
		})
		const fresh = new Page({i, j}, around)
		this.pages[at] = fresh
		return fresh
	}

	private missing(shelves: typeof this.fields | typeof this.pages, i: number, j: number) {
		return pipe(
			AROUND,
			Array.map(to => ({i: i + to[0], j: j + to[1]})),
			Array.findFirst(at => {
				const one = shelves[shelf(at.i, at.j)]
				return one?.i !== at.i || one.j !== at.j
			})
		)
	}

	// One more piece of the country round somebody, long before he can touch it: a page and its nine fields at once cost
	// more than a whole step has.
	scout(x: number, z: number) {
		Option.map(this.missing(this.pages, Math.floor(x / FIELD), Math.floor(z / FIELD)), at =>
			Option.match(this.missing(this.fields, at.i, at.j), {
				onNone: () => this.page(at.i, at.j),
				onSome: next => this.field(next.i, next.j)
			})
		)
	}

	// The wire carries one byte. Absolute field residues (rather than
	// discovery order) keep the target stable across a border and replay.
	// Within rope range only one of each 8x8 residue can ever be seen.
	ringsNear(x: number, z: number) {
		return Array.flatMap(Array.range(Math.floor((x - RING_SEARCH) / FIELD), Math.floor((x + RING_SEARCH) / FIELD)), i =>
			Array.flatMap(Array.range(Math.floor((z - RING_SEARCH) / FIELD), Math.floor((z + RING_SEARCH) / FIELD)), j => {
				const slot = residue(i) * 8 + residue(j)
				return Array.map(this.field(i, j).holds, (ring, index) => ({nth: FIELD_RINGS + slot * 2 + index, ring}))
			})
		)
	}
	// Resolve a wire address without enumerating every candidate again.
	hold(x: number, z: number, nth: number) {
		const slot = Math.floor((nth - FIELD_RINGS) / 2)
		return this.field(addressedCell(x, Math.floor(slot / 8)), addressedCell(z, slot % 8)).holds[nth % 2]
	}

	watch(x: number, z: number, see: (fight: Encounter) => void) {
		const j = Math.floor((z - 32) / FIELD)
		forRange(Math.floor((x - 32) / FIELD), Number.increment(Math.floor((x + 32) / FIELD)), a => {
			forRange(j, Number.increment(Math.floor((z + 32) / FIELD)), b => {
				Option.map(this.field(a, b).fight, see)
			})
		})
	}
	site(key: number) {
		const at = fieldAt(key)
		const site = this.map.district(Math.floor((at.i * FIELD) / DISTRICT), Math.floor((at.j * FIELD) / DISTRICT))
		return site?.key === key ? site : undefined
	}
	nearby(x: number, z: number, r: number, visit: (site: Site) => void) {
		forRange(Math.floor((x - r) / DISTRICT), Number.increment(Math.floor((x + r) / DISTRICT)), i => {
			forRange(Math.floor((z - r) / DISTRICT), Number.increment(Math.floor((z + r) / DISTRICT)), j => {
				const site = this.map.district(i, j)
				if (Predicate.isNotUndefined(site) && exactHypot(site.x - x, site.z - z) <= r) visit(site)
			})
		})
	}
	fight(key: number) {
		const at = fieldAt(key)
		return Option.getOrUndefined(this.field(at.i, at.j).fight)
	}
	// Where this boss is met.
	arena(boss: ArenaName, _x: number, _z: number) {
		return pipe(
			arenaKey(boss),
			Option.flatMap(key => Option.fromUndefinedOr(this.fight(key))),
			Option.filter(fight => Option.isSome(fight.arena) && fight.population[0] === boss),
			Option.getOrUndefined
		)
	}
	private foreground(from: Vec, to: Vec, distance: number) {
		const cut = new Cut()
		const end = new Vec().between(from, to, (distance - 12) / distance)
		const mx = (from.x + end.x) / 2
		const mz = (from.z + end.z) / 2
		return Array.some(Array.range(Math.floor((mx - 28) / FIELD), Math.floor((mx + 28) / FIELD)), i =>
			Array.some(Array.range(Math.floor((mz - 28) / FIELD), Math.floor((mz + 28) / FIELD)), j =>
				Array.some(this.field(i, j).walls, wall => cut.through(wall, from, end, 0.35))
			)
		)
	}
	start(random: number, accept: (at: SpawnPoint) => boolean) {
		// Pick a landmark first, then survey its approach. Sampling the
		// whole world first biases the opening towards empty, flat ground.
		// Expand beyond the opening region if the nearest approaches
		// are occupied. The second survey still requires a visible site.
		return Array.findFirst(Array.range(0, 255), k => {
			const span = k < 64 ? 13 : 64
			const i = Math.floor(scatter(random, k, 17) * 2 * span) - span
			const j = Math.floor(scatter(random, k, 23) * 2 * span) - span
			const site = this.map.district(i, j)
			if (Predicate.isUndefined(site)) return Option.none()
			return Array.findFirst(Array.range(0, 31), n => {
				const angle = n * 2.39996323 + site.seed * 6
				const d = 45 + scatter(random, n, k + 31) * 19
				const x = site.x + exactSin(angle) * d
				const z = site.z + exactCos(angle) * d
				if (basin(x, z) || Math.abs(z - site.z) < d * 0.34 || !this.map.clear(x, z, 2)) return Option.none()
				const y = this.map.read(x, z, 'bed')
				if (Math.abs(y - site.y) > d * 0.2) return Option.none()
				const from = new Vec(x, y + 1.9, z)
				const top = new Vec(site.x, site.y + 9, site.z)
				if (!this.map.clears(from, top, 0) || this.foreground(from, top, d)) return Option.none()
				const spot = {x, y, yaw: exactAtan2(site.x - x, site.z - z), z}
				return accept(spot) ? Option.some(spot) : Option.none()
			})
		})
	}

	// Everything within `r`: what the fields there drew themselves, then what reaches in from further away.
	private near(x: number, z: number, r: number, nearer: readonly Solid[]) {
		const span = {
			i0: Math.floor((x - r) / FIELD),
			i1: Math.floor((x + r) / FIELD),
			j0: Math.floor((z - r) / FIELD),
			j1: Math.floor((z + r) / FIELD),
			x0: x - r,
			x1: x + r,
			z0: z - r,
			z1: z + r
		}
		const walls = Array.copy(nearer)
		const guests = Array.empty<Solid>()
		function own(solid: Solid) {
			walls[walls.length] = solid
		}
		function guest(solid: Solid) {
			guests[guests.length] = solid
		}
		if (r <= CLOSE) {
			this.page(Math.floor(x / FIELD), Math.floor(z / FIELD)).closeTo(span, own, guest)
		} else {
			forRange(span.i0, Number.increment(span.i1), i => {
				forRange(span.j0, Number.increment(span.j1), j => {
					this.page(i, j).within(span, own, guest)
				})
			})
		}
		return Array.isArrayEmpty(guests) ? walls : [...walls, ...guests]
	}

	// The country with the Lagoon in its middle.
	land(lagoon: Land) {
		const map = this.map
		const [calm, open] = map.biome.wind
		function ground(x: number, z: number) {
			return basin(x, z) ? lagoon.ground(x, z) : map.read(x, z, 'bed')
		}

		return {
			...lagoon,
			country: Option.some(this),
			exposure: (x, z, y) => smooth(y, calm, open) * (1 - smaller(0.65, larger(0, map.read(x, z, 'grove')))),
			floor: (x, z, y) => {
				if (basin(x, z)) return lagoon.floor(x, z, y)
				const base = map.read(x, z, 'bed')
				const ceiling = y + STEP_HEIGHT
				if (base > ceiling) return Infinity
				return this.page(Math.floor(x / FIELD), Math.floor(z / FIELD)).floor(x, z, base, ceiling)
			},
			ground,
			near: (x, z, r) => this.near(x, z, r, larger(Math.abs(x), Math.abs(z)) < r + 26 ? lagoon.near(x, z, r) : []),
			roof: (x, z, y) =>
				basin(x, z) ? lagoon.roof(x, z, y) : this.page(Math.floor(x / FIELD), Math.floor(z / FIELD)).roof(x, z, y),
			surface: (x, z, y) => {
				if (basin(x, z) || y > ground(x, z) + 0.07) return 'stone'
				if (distanceToRoad(map.roads.field(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z) < 1.25) return 'stone'
				return y - map.read(x, z, 'water') < 0.7 ? 'sand' : 'earth'
			},
			water: (x, z) => (basin(x, z) ? 0 : map.read(x, z, 'water'))
		} satisfies Land
	}
}

// The infinite country: plans each field the first time somebody asks for it, and answers what is where.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Encounter} from './encounter.ts'
import {Errand, finish} from './errand.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {planField} from './field.ts'
import type {Field} from './field.ts'
import {FIELD_RINGS, STEP_HEIGHT} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Flat} from './math.ts'
import {CLOSE, Page} from './page.ts'
import {RING_SEARCH} from './passage.ts'
import {arenaIn} from './posts.ts'
import type {ArenaName} from './posts.ts'
import {Cut} from './solid.ts'
import type {Solid} from './solid.ts'
import {basin, DISTRICT, FIELD, fieldAt, PITCH, REALM, scatter, WORLD_SEED} from './survey.ts'
import {wardsAt} from './town.ts'
import {Vec} from './vector.ts'
import type {Site as Ward} from './ward.ts'
import type {Site} from './watershed.ts'
import {distanceToTrail, Watershed} from './watershed.ts'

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

function fieldsWithin(x: number, z: number, r: number) {
	return Array.cartesianWith(
		Array.range(Math.floor((x - r) / FIELD), Math.floor((x + r) / FIELD)),
		Array.range(Math.floor((z - r) / FIELD), Math.floor((z + r) / FIELD)),
		(i, j) => ({i, j})
	)
}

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

// Cells in the order somebody in the middle one reaches them.
function outward(reach: number) {
	return pipe(
		Array.range(-reach, reach),
		Array.flatMap(i => Array.map(Array.range(-reach, reach), j => ({far: i * i + j * j, i, j}))),
		Array.sortBy(Order.mapInput(Order.Number, cell => cell.far))
	)
}
// Holds are looked for a rope's length away: the fields one step beyond that come first.
const FIELDS_AHEAD = outward(Math.ceil((RING_SEARCH + FIELD) / FIELD))
const REALMS_AHEAD = outward(2)
const REALMS_FAR = outward(5)
const CELLS = Number.round(FIELD / PITCH, 0)

export class Country {
	readonly map: Watershed
	private readonly fields = Array.allocate<Field>(2048)
	private readonly pages = Array.allocate<Page>(2048)

	constructor(shore: (x: number, z: number) => number, seed = WORLD_SEED) {
		this.map = new Watershed(seed, shore)
	}

	field(i: number, j: number) {
		const at = shelf(i, j)
		const known = this.fields[at]
		if (known?.i === i && known.j === j) return known
		const fresh = planField(this.map, i, j)
		this.fields[at] = fresh
		return fresh
	}

	private scouting = Option.none<Errand<void>>()
	// One small piece of the land ahead of somebody. Says whether there is more to do.
	scout(x: number, z: number) {
		if (Option.exists(this.scouting, errand => errand.step())) return true
		this.scouting = pipe(
			this.nextField(x, z),
			Option.orElse(() => this.nextPage(x, z)),
			Option.orElse(() => this.nextRealm(x, z))
		)
		return Option.isSome(this.scouting)
	}
	private nextPage(x: number, z: number) {
		return pipe(
			AROUND,
			Array.map(to => ({i: Math.floor(x / FIELD) + to[0], j: Math.floor(z / FIELD) + to[1]})),
			Array.findFirst(at => {
				const known = this.pages[shelf(at.i, at.j)]
				return known?.i !== at.i || known.j !== at.j
			}),
			Option.map(at => new Errand(this.laid(at.i, at.j)))
		)
	}
	private *laid(i: number, j: number) {
		yield
		this.page(i, j)
	}
	private nextField(x: number, z: number) {
		const a = Math.floor(x / FIELD)
		const b = Math.floor(z / FIELD)
		return pipe(
			FIELDS_AHEAD,
			Array.findFirst(cell => {
				const known = this.fields[shelf(a + cell.i, b + cell.j)]
				return known?.i !== a + cell.i || known.j !== b + cell.j
			}),
			Option.map(cell => new Errand(this.approach(a + cell.i, b + cell.j)))
		)
	}
	private nextRealm(x: number, z: number) {
		return Array.findFirst(REALMS_AHEAD, cell => {
			const realm = this.map.realm(x + cell.i * REALM, z + cell.j * REALM)
			return realm.step() ? Option.some(new Errand(finish(realm))) : Option.none()
		})
	}
	private *approach(i: number, j: number) {
		const realm = this.map.realm((i + 0.5) * FIELD, (j + 0.5) * FIELD)
		yield* finish(realm)
		for (const site of Option.match(realm.value.town, {
			onNone: () => Array.empty<Ward>(),
			onSome: town => wardsAt(town, i, j)
		})) {
			yield* finish(site.work)
		}
		// Whose margin it reads, too.
		for (const to of AROUND) yield* this.map.roads.lay(i + to[0], j + to[1])
		// Its own lattice and the margin that slopes are read over.
		for (const row of Array.range(-3, CELLS + 3)) {
			forRange(-3, CELLS + 4, k => {
				this.map.node(i * CELLS + k, j * CELLS + row)
			})
			yield
		}
		this.field(i, j)
	}

	// The nearest great fight of that name, some three kilometres round.
	arena(name: ArenaName, x: number, z: number) {
		return Option.getOrUndefined(
			Array.findFirst(REALMS_FAR, cell => arenaIn(this.map, name, x + cell.i * REALM, z + cell.j * REALM))
		)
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
	// Who walks the roads within `r` metres.
	patrols(at: Flat, r: number) {
		return pipe(
			fieldsWithin(at.x, at.z, r),
			Array.map(cell => this.field(cell.i, cell.j).fight),
			Array.getSomes,
			Array.filter(
				fight => Array.isReadonlyArrayNonEmpty(fight.beat) && exactHypot(fight.at.x - at.x, fight.at.z - at.z) < r
			)
		)
	}
	// Who lives within `r` metres, as far as the land there has been surveyed: nobody waits for it.
	inhabited(x: number, z: number, r: number) {
		return pipe(
			fieldsWithin(x, z, r),
			Array.map(cell => {
				const known = this.fields[shelf(cell.i, cell.j)]
				return known?.i === cell.i && known.j === cell.j ? known.fight : Option.none<Encounter>()
			}),
			Array.getSomes,
			Array.filter(fight => exactHypot(fight.at.x - x, fight.at.z - z) < r)
		)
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
	// The field round a place, unless it is known already.
	private *survey(x: number, z: number) {
		const i = Math.floor(x / FIELD)
		const j = Math.floor(z / FIELD)
		const known = this.fields[shelf(i, j)]
		if (known?.i !== i || known.j !== j) yield* this.approach(i, j)
	}
	// Where a newcomer begins. Pick a landmark first, then survey its approach: sampling the whole world first biases the
	// opening towards empty, flat ground. Expand beyond the opening region if the nearest approaches are occupied.
	*start(random: number, accept: (at: SpawnPoint) => boolean) {
		for (const k of Array.range(0, 255)) {
			const span = k < 64 ? 13 : 64
			const i = Math.floor(scatter(random, k, 17) * 2 * span) - span
			const j = Math.floor(scatter(random, k, 23) * 2 * span) - span
			yield* finish(this.map.realm((i + 0.5) * DISTRICT, (j + 0.5) * DISTRICT))
			const found = Option.map(
				Option.fromUndefinedOr(this.map.district(i, j)),
				site => new Errand(this.outlook(site, Math.floor(random) + k, accept))
			)
			for (const errand of Option.toArray(found)) yield* finish(errand)
			const spot = Option.flatMap(found, errand => errand.value)
			if (Option.isSome(spot)) return spot
		}
		return Option.none<SpawnPoint>()
	}
	// Where one stands to look at a landmark, some way off to its north or south.
	private *outlook(site: Site, random: number, accept: (at: SpawnPoint) => boolean) {
		for (const n of Array.range(0, 31)) {
			const angle = n * 2.39996323 + site.seed * 6
			const d = 45 + scatter(random, n, 31) * 19
			const x = site.x + exactSin(angle) * d
			const z = site.z + exactCos(angle) * d
			const spot = yield* this.stand({x, yaw: exactAtan2(site.x - x, site.z - z), z}, site, d)
			if (Option.exists(spot, accept)) return spot
		}
		return Option.none<SpawnPoint>()
	}
	// A place that is good to stand on and has nothing between it and its landmark.
	private *stand(at: Flat & {readonly yaw: number}, site: Site, d: number) {
		if (basin(at.x, at.z) || Math.abs(at.z - site.z) < d * 0.34) return Option.none<SpawnPoint>()
		yield* this.survey(at.x, at.z)
		const y = this.map.read(at.x, at.z, 'bed')
		if (!this.map.clear(at.x, at.z, 2) || Math.abs(y - site.y) > d * 0.2) return Option.none<SpawnPoint>()
		const from = new Vec(at.x, y + 1.9, at.z)
		const top = new Vec(site.x, site.y + 9, site.z)
		if (!this.map.clears(from, top, 0)) return Option.none<SpawnPoint>()
		// All that its foreground reads, and then all that reaches the place itself.
		for (const step of Array.range(1, 4)) {
			yield* this.survey(lerp(at.x, site.x, step / 4), lerp(at.z, site.z, step / 4))
		}
		if (this.foreground(from, top, d)) return Option.none<SpawnPoint>()
		for (const to of AROUND) yield* this.survey(at.x + to[0] * FIELD, at.z + to[1] * FIELD)
		return Option.some<SpawnPoint>({...at, y})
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
		function ground(x: number, z: number) {
			return basin(x, z) ? lagoon.ground(x, z) : map.read(x, z, 'bed')
		}

		return {
			...lagoon,
			country: Option.some(this),
			exposure: (x, z, y) =>
				smooth(y, ...map.biomeAt(x, z).wind) * (1 - smaller(0.65, larger(0, map.read(x, z, 'grove')))),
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
				if (distanceToTrail(map.roads.field(Math.floor(x / FIELD), Math.floor(z / FIELD)), x, z) < 1.25) return 'stone'
				return y - map.read(x, z, 'water') < 0.7 ? 'sand' : 'earth'
			},
			water: (x, z) => (basin(x, z) ? 0 : map.read(x, z, 'water'))
		} satisfies Land
	}
}

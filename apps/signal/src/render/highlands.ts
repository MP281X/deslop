import {Array, MutableHashMap, Number, Option, Order, Predicate, Record, Struct, pipe} from 'effect'

import type {Engine, Journey} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {Count, Held} from './meter.ts'

import type {Country, Feature} from '#rules/country.ts'
import {f32, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {KIT} from '#rules/sites.ts'
import {Way} from '#rules/solid.ts'
import type {Site} from '#rules/watershed.ts'
import {distanceToRoad, FIELD, PITCH, scatter} from '#rules/watershed.ts'
import {Step} from '#stage/watch.ts'

// Every child covers exactly one quarter of a parent's samples. Odd
// vertices move onto the parent's diagonal before the coarser tile replaces
// them. Both sides of a boundary use global lattice coordinates, even at -1.
const CELLS = 25
const STRIDE = 12
const PLOT = 16
const GRID = 26 * 26
const MEADOW = 268
const ROOT = 4
const HORIZON = 720
const SIDE = CELLS * PITCH
const RANGE = Math.ceil(HORIZON / (SIDE * ROOT))
// Instances of grass on a whole tile.
const BLADES = Number.decrement(CELLS * 26)

const byDistance = Order.mapInput(Number.Order, (tile: Tile) => tile.distance)
const byRing = Order.mapInput(
	Number.Order,
	(offset: {readonly da: number; readonly db: number}) => offset.da * offset.da + offset.db * offset.db
)

// Precomputed 15x15 field offsets ordered nearest-first so 2048-cap eviction only drops the farthest horizon props.
const FIELD_OFFSETS = pipe(
	Array.range(0, 224),
	Array.map(k => ({da: (k % 15) - 7, db: Math.floor(k / 15) - 7})),
	Array.sort(byRing)
)

type Tile = {
	readonly buffer: GPUBuffer
	count: number
	readonly crowns: readonly (readonly number[])[]
	distance: number
	first: number
	readonly foam: readonly number[]
	last: number
	readonly waterCount: number
}
type View = (x: number, z: number, r: number) => boolean

class GuidingWind {
	visible = false
	private key = -1
	private cleared = false
	private since = 0
	step(
		journey: Journey,
		country: Country,
		eye: {readonly x: number; readonly z: number},
		visit: (site: Site, d: number, lit: boolean) => void
	) {
		const [heroX, y, heroZ] = journey.state.hero ?? [eye.x, 0, eye.z]
		const seals = journey.state.seals ?? []
		const closest = {d: Infinity, x: heroX, z: heroZ}
		const local = {d: Infinity, key: -1, x: heroX, z: heroZ}
		function survey(site: Site) {
			const lit = site.kind !== 'shrine' || Array.contains(seals, site.key)
			const d = Math.hypot(site.x - heroX, site.z - heroZ)
			if (site.kind === 'shrine') {
				if (!lit && d < closest.d) {
					closest.x = site.x
					closest.z = site.z
					closest.d = d
				}
				if (d < 80 && d < local.d) {
					local.d = d
					local.key = site.key
					local.x = site.x
					local.z = site.z
				}
			}
			if (d < 470) visit(site, d, lit)
		}
		country.nearby(heroX, heroZ, 520, survey)
		// Once the whole valley is restored, keep drawing the way over
		// the next ridge. Don't submit the local masonry a second time.
		if (closest.d === Infinity) {
			country.nearby(heroX, heroZ, 1040, site => {
				if (Math.hypot(site.x - heroX, site.z - heroZ) > 520) survey(site)
			})
		}
		const cleared = Array.contains(seals, local.key)
		if (local.key !== this.key) this.since = -100
		else if (cleared && !this.cleared) this.since = journey.time
		this.key = local.key
		this.cleared = cleared
		const radius = cleared ? (journey.time - this.since) * 12 : -1
		journey.frame.set([local.x, local.z, radius, local.key >= 0 && radius < 35 ? 1 : 0], 84)
		this.visible = closest.d < Infinity && closest.d > 9 && larger(Math.abs(heroX), Math.abs(heroZ)) > 29
		if (this.visible) {
			const dx = (closest.x - heroX) / closest.d
			const dz = (closest.z - heroZ) / closest.d
			journey.frame.set([dx, dz, smaller(17, closest.d), journey.state.calm === true ? 0 : 1], 88)
			forRange(0, 4, k => {
				const s = Number.increment(k) * 4.25
				journey.frame.set([country.map.read(heroX + dx * s, heroZ + dz * s, 'bed') - y], 92 + k)
			})
		}
	}
}

class PropBucket {
	readonly buffer: GPUBuffer
	readonly data: Float32Array
	readonly farData: Float32Array
	nearCount = 0
	farCount = 0
	near = 0
	total = 0
	// Wanted in this picture, but the buffer was full.
	dropped = 0

	constructor(engine: Engine) {
		this.data = new Float32Array(2048 * STRIDE)
		this.farData = new Float32Array(2048 * STRIDE)
		this.buffer = engine.device.createBuffer({
			label: Held.Prop,
			size: this.data.byteLength,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
	}

	reset() {
		this.nearCount = 0
		this.farCount = 0
		this.dropped = 0
	}

	add(values: readonly number[], options: {readonly near: boolean}) {
		if (options.near) {
			if (this.nearCount >= 2048) {
				this.dropped += 1
				return
			}
			this.data.set(values, this.nearCount * STRIDE)
			this.nearCount += 1
		} else {
			if (this.farCount >= 2048) {
				this.dropped += 1
				return
			}
			this.farData.set(values, this.farCount * STRIDE)
			this.farCount += 1
		}
	}

	flush(queue: GPUQueue) {
		const keepFar = Number.min(this.farCount, 2048 - this.nearCount)
		if (keepFar > 0) {
			this.data.set(this.farData.subarray(0, keepFar * STRIDE), this.nearCount * STRIDE)
		}
		this.dropped += this.farCount - keepFar
		this.near = this.nearCount
		this.total = this.nearCount + keepFar
		if (this.total > 0) queue.writeBuffer(this.buffer, 0, this.data, 0, this.total * STRIDE)
	}

	destroy() {
		this.buffer.destroy()
	}
}

type PropBuckets = {
	readonly arch: PropBucket
	readonly bed: PropBucket
	readonly birch: PropBucket
	readonly column: PropBucket
	readonly crowns: PropBucket
	readonly oak: PropBucket
	readonly orchard: PropBucket
	readonly pine: PropBucket
	readonly ring: PropBucket
	readonly rockA: PropBucket
	readonly rockB: PropBucket
	readonly ruin: PropBucket
}

function treeTarget(buckets: PropBuckets, name: string) {
	if (name === 'pine') return {bucket: buckets.pine, kind: 4, spreadMax: 0.9, spreadMin: 0.68}
	if (name === 'orchard') return {bucket: buckets.orchard, kind: 5, spreadMax: 0.84, spreadMin: 0.62}
	if (name === 'birch') return {bucket: buckets.birch, kind: 6, spreadMax: 1.04, spreadMin: 0.78}
	return {bucket: buckets.oak, kind: 3, spreadMax: 1.32, spreadMin: 1.02}
}

function addSolidInstance(buckets: PropBuckets, item: Feature, snow: number, options: {readonly near: boolean}) {
	if (
		item.solid.name === 'oak' ||
		item.solid.name === 'orchard' ||
		item.solid.name === 'birch' ||
		item.solid.name === 'pine'
	) {
		const groundY = Number.increment(item.solid.y0)
		const height = Number.max(2.6, item.solid.y1 - groundY)
		const ang = item.seed * 6.283185 + item.solid.centre.x * 0.17 + item.solid.centre.z * 0.23
		const target = treeTarget(buckets, item.solid.name)
		const aspectHash = Math.abs(Math.sin(item.solid.centre.x * 1.13 + item.solid.centre.z * 0.79))
		const spread = height * (target.spreadMin + (target.spreadMax - target.spreadMin) * aspectHash)
		const zStretch = 0.86 + 0.28 * ((item.seed * 7.3) % 1)
		target.bucket.add(
			[
				item.solid.centre.x,
				groundY,
				item.solid.centre.z,
				target.kind,
				spread,
				height,
				spread * zStretch,
				item.seed,
				Math.cos(ang),
				Math.sin(ang),
				snow,
				item.solid.half.x
			],
			options
		)
		return
	}
	const axis = item.solid.axes[0]
	if (item.solid.name === 'outcrop') {
		const groundY = item.solid.y0 + 1.92
		const height = Number.max(0.55, item.solid.y1 - groundY)
		;(item.seed < 0.5 ? buckets.rockA : buckets.rockB).add(
			[
				item.solid.centre.x,
				groundY,
				item.solid.centre.z,
				2,
				item.solid.half.x * 1.12,
				height,
				item.solid.half.z * 1.12,
				item.seed,
				axis.x,
				axis.z,
				snow,
				1
			],
			options
		)
		return
	}
	const column = item.solid.name === 'column' || Option.isSome(item.ring)
	if (column || item.solid.name === 'ruin' || item.solid.name === 'causeway') {
		// The hoop marks the pier from afar; the rope takes hold of the stone under it.
		if (Option.isSome(item.ring)) {
			buckets.ring.add(
				[
					item.solid.centre.x,
					item.solid.centre.y,
					item.solid.centre.z,
					7,
					1,
					1,
					1,
					item.seed,
					axis.x,
					axis.z,
					snow,
					item.solid.half.y + 0.36
				],
				options
			)
		}
		;(column ? buckets.column : buckets.ruin).add(
			[
				item.solid.centre.x,
				item.solid.centre.y,
				item.solid.centre.z,
				2,
				item.solid.half.x,
				item.solid.half.y,
				item.solid.half.z,
				item.seed,
				axis.x,
				axis.z,
				snow,
				0
			],
			options
		)
	}
}

// Stagger courses into the existing walls, not across the stream or
// grapple landing. The shelf under each stack stays the collision mesh.
function ledges(
	buckets: PropBuckets,
	site: {
		readonly drop: number
		readonly dx: number
		readonly dz: number
		readonly level: number
		readonly x: number
		readonly z: number
	},
	options: {readonly near: boolean}
) {
	const floor = site.level - site.drop * 0.5
	for (const sign of [-1, 1]) {
		forRange(0, 5, column => {
			const key = Number.increment(column) * sign
			const seed = scatter(Math.floor(site.x), key, Math.floor(site.z))
			const bank = sign * (2.54 + column * 1.67 + 0.34 * seed)
			const top = site.drop + 1.5 + seed * 1.25
			const rows = Math.ceil(top / (0.69 + 0.38 * seed))
			forRange(0, rows, row => {
				const j = scatter(key, row, Math.floor(site.z))
				const across = bank + sign * (0.73 * j + row * 0.026)
				const along = -1.08 + row * 0.077 + 0.88 * j - 0.81 * seed
				const height = top / rows
				const angle = Math.atan2(site.dx, -site.dz) + 0.74 * (j - 0.5)
				buckets.bed.add(
					[
						site.x + site.dx * along - site.dz * across,
						floor + (row - 0.19) * height,
						site.z + site.dz * along + site.dx * across,
						2,
						1.02 + j * 0.69,
						height * (1.05 + 0.38 * j),
						0.94 + j * 0.36,
						j,
						Math.cos(angle),
						Math.sin(angle),
						0,
						0
					],
					options
				)
			})
			// Water-worn cores break up the last course at the plunge pool.
			const along = -1.52 - 1.42 * seed
			const across = sign * (1.39 + 0.68 * column + 0.46 * seed)
			const size = 0.49 + 0.46 * seed
			buckets.rockB.add(
				[
					site.x + site.dx * along - site.dz * across,
					floor - 0.13,
					site.z + site.dz * along + site.dx * across,
					2,
					size,
					0.36 + seed,
					size * 0.89,
					seed,
					Math.cos(key),
					Math.sin(key),
					0,
					0
				],
				options
			)
		})
	}
}

// The recessed limestone buttresses flanking the Lagoon curtain.
function limestone(bucket: PropBucket) {
	for (const shelf of [
		[-11.33, -7.72, 8.5, 1.53],
		[-4.83, -8.86, 7.2, 1.36],
		[-11.87, -3.11, 9.7, 1.8],
		[-11.04, 2.52, 8.3, 1.57]
	] as const) {
		const [x, z, height, radius] = shelf
		forRange(0, 10, i => {
			const v = scatter(i, Math.floor(z), 17)
			bucket.add(
				[
					x + 0.41 * v,
					i * height * 0.1 - 0.22,
					z + 0.53 * v,
					2,
					radius * (1.19 - 0.24 * v),
					height * 0.118,
					radius * (0.83 + 0.41 * v),
					v,
					Math.cos(v),
					Math.sin(v),
					0,
					0
				],
				{near: true}
			)
		})
	}
}

// Cache sparse roots with the tile. The same lattice survives all
// three resolutions; exclude the duplicate east and south edges.
function crownAt(values: Float32Array, k: number, i: number, j: number, world: number) {
	if (i % ROOT !== 0 || j % ROOT !== 0 || k % 26 === CELLS || k >= GRID - 26) return Option.none<readonly number[]>()
	const seed = scatter(i, j, world)
	if (seed >= 0.052) return Option.none<readonly number[]>()
	const at = k * PLOT
	const dx = f32(values, at + 4)
	const dz = f32(values, at + 5)
	const bed = f32(values, Number.increment(at))
	if (
		f32(values, at + 15) <= -0.46 ||
		bed <= f32(values, at + 10) + 0.48 ||
		f32(values, at + 7) >= 0.39 ||
		Math.hypot(dx, dz) >= 0.79
	) {
		return Option.none<readonly number[]>()
	}
	const size = scatter(j, i, 721)
	const spire = seed < 0.009
	const height = (spire ? 5.3 : 2.7) * (0.68 + 0.86 * size)
	return Option.some([
		i * PITCH,
		bed,
		j * PITCH,
		spire ? 8 : 9,
		height * (spire ? 0.124 : 0.36),
		height,
		height * (spire ? 0.114 : 0.32),
		size,
		dx,
		dz,
		seed * 109,
		0
	])
}

export function elevation(country: Country, values: Float32Array, x: number, z: number, step: number) {
	const way = new Way()
	const state = {crowns: Array.empty<readonly number[]>(), foam: Array.empty<number>(), wet: false}
	// A field spans two fine tiles. Keep grass out of the arch approach.
	const field = step <= 2 ? country.field(Math.floor((x * PITCH) / FIELD), Math.floor((z * PITCH) / FIELD)) : undefined
	const decks = step === 1 ? Array.filter(field?.features ?? [], f => f.solid.name === 'causeway') : []
	forRange(0, GRID, k => {
		const i = x + (k % 26) * step
		const j = z + Math.floor(k / 26) * step
		const a = step === ROOT ? 0 : i - step * 2 * Math.floor(i / (step * 2))
		const b = step === ROOT ? 0 : j - step * 2 * Math.floor(j / (step * 2))
		const point = country.map.node(i, j)
		const lo = country.map.node(i - a, j - b)
		const hi = country.map.node(i + a, j + b)
		const h = (lo.bed + hi.bed) * 0.5
		const w = (lo.water + hi.water) * 0.5
		if (point.bed <= point.water || h <= w) state.wet = true
		const west = country.map.node(i - step, j)
		const east = country.map.node(i + step, j)
		const north = country.map.node(i, j - step)
		const south = country.map.node(i, j + step)
		const span = 2 * step * PITCH
		const dx = (west.bed - east.bed) / span
		const dz = (north.bed - south.bed) / span
		const wx = (west.water - east.water) / span
		const wz = (north.water - south.water) / span
		// A concave break in the water profile marks the foot, not the crest.
		const plunge = larger(larger(west.water, east.water), larger(north.water, south.water)) - point.water
		const ahead = point.water - smaller(smaller(west.water, east.water), smaller(north.water, south.water))
		const impact =
			point.fall * smooth(plunge / (span * 0.5), 0.13, 1.12) * (1 - smooth(ahead / (span * 0.5), 0.05, 0.72))
		const u = i * PITCH
		const v = j * PITCH
		if (impact > 0.58 && point.water > point.bed + 0.08 && step <= 2 && k % 26 < CELLS && k < GRID - 26) {
			const at = state.foam.length
			state.foam[at] = u
			state.foam[Number.increment(at)] = point.water
			state.foam[at + 2] = v
			state.foam[at + 3] = scatter(i, j, country.map.seed)
		}
		const trail = Predicate.isUndefined(field) ? 0 : larger(0, 1 - distanceToRoad(field.roads, u, v) / 2.8)
		const verge = trail > 0 && point.bed > point.water ? -trail * 2 : impact
		const covered = Array.some(decks, f => {
			const cx = u + PITCH * 0.5
			const cz = v + PITCH * 0.5
			return f.solid.beside(cx, cz, 0.43) && f.solid.away(cx, cz, way).d < 0.43
		})
		values.set(
			[
				u,
				point.bed,
				v,
				step * SIDE,
				dx,
				dz,
				point.grove,
				point.snow,
				h,
				w,
				point.water,
				point.fall * Math.hypot(wx, wz),
				east.bed - point.bed,
				south.bed - point.bed,
				country.map.node(i + step, j + step).bed - point.bed,
				covered ? -1 : verge
			],
			k * PLOT
		)
		Option.map(crownAt(values, k, i, j, country.map.seed), crown => {
			state.crowns[state.crowns.length] = crown
		})
	})
	return state
}

export type HighlandsPrograms = {
	readonly blade: GPURenderPipeline
	readonly crown: GPURenderPipeline
	readonly earth: GPURenderPipeline
	readonly guide: GPURenderPipeline
	readonly propLeaf: GPURenderPipeline
	readonly propSolid: GPURenderPipeline
	readonly river: GPURenderPipeline
	readonly streamer: GPURenderPipeline
}

export function highlands(engine: Engine, country: Country, grove: GroveKit) {
	const device = engine.device
	const cache = MutableHashMap.empty<string, Tile>()
	const bank = Array.empty<Tile>()
	const terrain = Array.empty<Tile>()
	const rivers = Array.empty<Tile>()
	const grassNear = Array.empty<Tile>()
	const grassMid = Array.empty<Tile>()
	const grassFar = Array.empty<Tile>()
	const shade = Array.empty<Tile>()
	const eye = {tick: 0, x: 0, z: 0}
	const values = new Float32Array(GRID * PLOT)
	// One index buffer for both meshes. Six unique corners per bent
	// stamp; the first stamp can instead be three independent petals.
	const terrainCount = CELLS * CELLS * 6
	const water = new Uint16Array(terrainCount)
	const crownStart = terrainCount + 72
	const crownCount = 12 * 12 * 6
	const indices = new Uint16Array(crownStart + crownCount)
	// Share ring vertices across the seam and the neighbouring tiers.
	forRange(0, 12 * 12, k => {
		const next = k % 12 === 11 ? k - 11 : Number.increment(k)
		indices.set([k, next, k + 12, next, next + 12, k + 12], crownStart + 6 * k)
	})
	forRange(0, 72, k => {
		const start = k - (k % 12)
		const corner = [0, 1, 2, 1, 4, 2, 2, 4, 8, 4, 10, 8][k % 12] ?? 0
		indices[terrainCount + k] = k < 12 ? k : start + corner
	})
	forRange(0, CELLS * CELLS, k => {
		const i = k + Math.floor(k / CELLS)
		indices.set([i, i + 26, i + 27, i, i + 27, Number.increment(i)], k * 6)
	})
	const order = device.createBuffer({
		label: Held.Terrain,
		size: indices.byteLength,
		usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST
	})
	device.queue.writeBuffer(order, 0, indices)

	const buckets: PropBuckets = {
		arch: new PropBucket(engine),
		bed: new PropBucket(engine),
		birch: new PropBucket(engine),
		column: new PropBucket(engine),
		crowns: new PropBucket(engine),
		oak: new PropBucket(engine),
		orchard: new PropBucket(engine),
		pine: new PropBucket(engine),
		ring: new PropBucket(engine),
		rockA: new PropBucket(engine),
		rockB: new PropBucket(engine),
		ruin: new PropBucket(engine)
	}
	const masonry = Array.map(KIT.literals, (name, k) => ({
		bucket: new PropBucket(engine),
		kind: 8 + k,
		mesh: grove[name],
		name
	}))
	const allBuckets = [...Record.values(buckets), ...Array.map(masonry, Struct.get('bucket'))]
	function addMasonry(item: Feature, options: {readonly lit: boolean; readonly near: boolean}) {
		const s = item.solid
		pipe(
			masonry,
			Array.findFirst(p => p.name === s.name),
			Option.map(p =>
				p.bucket.add(
					[
						s.centre.x,
						s.y0,
						s.centre.z,
						p.kind,
						2 * s.half.x,
						2 * s.half.y,
						2 * s.half.z,
						item.seed,
						s.axes[0].x,
						s.axes[0].z,
						country.map.read(s.centre.x, s.centre.z, 'snow'),
						options.lit ? 1 : 0
					],
					options
				)
			)
		)
	}
	const wind = new GuidingWind()
	const sprayData = new Float32Array(160 * 4)
	const sprayBuf = device.createBuffer({
		label: Held.Prop,
		size: sprayData.byteLength,
		usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
	})
	const sprayCount = {n: 0}

	function distance(x: number, z: number, size: number) {
		return larger(Math.abs(x + size / 2 - eye.x), Math.abs(z + size / 2 - eye.z)) - size / 2
	}

	// Both sheet and bed move toward their parent meshes. A triangle
	// stays dry only if all three corners stay dry at both resolutions.
	function wet(k: number) {
		const at = (indices[k] ?? 0) * PLOT
		return f32(values, at + 10) >= f32(values, Number.increment(at)) || f32(values, at + 9) >= f32(values, at + 8)
	}
	function patch(x: number, z: number, step: number, visible: View) {
		const size = step * SIDE
		const a = x * PITCH
		const b = z * PITCH
		const d = distance(a, b, size)
		if (d > HORIZON) return
		const cove = larger(Math.abs(eye.x), Math.abs(eye.z)) < 190 && a <= 0 && b <= 0 && a >= -size && b >= -size
		if (step > 1 && (d < size * 1.65 || cove)) {
			const half = step * 0.5
			const next = x + CELLS * half
			const down = z + CELLS * half
			patch(x, z, half, visible)
			patch(next, z, half, visible)
			patch(x, down, half, visible)
			patch(next, down, half, visible)
			return
		}
		if (cove && step === 1) return
		const key = `${x}:${z}:${step}`
		const tile = pipe(
			cache,
			MutableHashMap.get(key),
			Option.getOrElse(() => {
				const index = Number.decrement(bank.length)
				const spare = bank[index]
				if (Predicate.isNotUndefined(spare)) bank.length = index
				const buffer =
					spare?.buffer ??
					device.createBuffer({
						label: Held.Terrain,
						size: values.byteLength + water.byteLength,
						usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX
					})
				engine.meter.add(Count.TilesGenerated, 1)
				if (Predicate.isNotUndefined(spare)) engine.meter.add(Count.TilesReused, 1)
				const surface = elevation(country, values, x, z, step)
				device.queue.writeBuffer(buffer, 0, values)
				const state = {count: 0}
				if (surface.wet) {
					forRange(0, terrainCount / 3, triangle => {
						const i = triangle * 3
						if (!wet(i) && !wet(Number.increment(i)) && !wet(i + 2)) return
						water[state.count] = indices[i] ?? 0
						water[Number.increment(state.count)] = indices[Number.increment(i)] ?? 0
						water[state.count + 2] = indices[i + 2] ?? 0
						state.count += 3
					})
				}
				if (state.count > 0) {
					device.queue.writeBuffer(buffer, values.byteLength, water, 0, state.count + (state.count % 2))
				}
				const slot: Tile = {
					buffer,
					count: 0,
					crowns: surface.crowns,
					distance: d,
					first: 0,
					foam: surface.foam,
					last: eye.tick,
					waterCount: state.count
				}
				MutableHashMap.set(cache, key, slot)
				return slot
			})
		)
		tile.last = eye.tick
		if (d < 48) shade[shade.length] = tile
		const blades = d < MEADOW ? BLADES : 0
		if (!visible(a + size / 2, b + size / 2, size * 0.72)) {
			engine.meter.add(Count.TilesCulled, 1)
			engine.meter.add(Count.GrassCulled, blades)
			return
		}
		engine.meter.add(Count.TilesDrawn, 1)
		terrain[terrain.length] = tile
		tile.distance = d
		if (tile.waterCount > 0) rivers[rivers.length] = tile
		const localZ = eye.z - b
		if (d >= MEADOW) return
		for (const crown of tile.crowns) buckets.crowns.add(crown, {near: d < 52})
		// Submit only rows within the farthest fan's reach. Keep the
		// original instance index so deck exclusions and seams stay put.
		// Subtract the tile origin first so adding the reach in world
		// coordinates can't round a just-visible row out of the range.
		const start = larger(0, Math.floor((localZ - MEADOW) / (PITCH * step)))
		const end = smaller(CELLS, Math.ceil((localZ + MEADOW) / (PITCH * step)))
		tile.first = start * 26
		tile.count = Number.decrement((end - start) * 26)
		engine.meter.add(Count.GrassDrawn, tile.count)
		engine.meter.add(Count.GrassCulled, blades - tile.count)
		const farBand = d < 28 ? grassMid : grassFar
		const band = d < 16 ? grassNear : farBand
		band[band.length] = tile
	}

	function drawTiles(pass: GPURenderPassEncoder, program: GPURenderPipeline, tiles: readonly Tile[], vertices: number) {
		if (Array.isReadonlyArrayEmpty(tiles)) return
		pass.setPipeline(program)
		for (const tile of tiles) {
			pass.setVertexBuffer(0, tile.buffer, 0, values.byteLength)
			if (vertices === 0) pass.drawIndexed(terrainCount)
			else pass.drawIndexed(tile.distance >= 52 ? 12 : vertices, tile.count, terrainCount, 0, tile.first)
		}
	}

	return {
		destroy() {
			for (const tile of [...bank, ...MutableHashMap.values(cache)]) {
				tile.buffer.destroy()
			}
			for (const b of allBuckets) b.destroy()
			sprayBuf.destroy()
			order.destroy()
		},
		draw(pass: GPURenderPassEncoder, programs: HighlandsPrograms) {
			pass.setIndexBuffer(order, 'uint16')
			drawTiles(pass, programs.earth, Array.sort(terrain, byDistance), 0)
			pass.setPipeline(programs.river)
			for (const tile of rivers) {
				pass.setVertexBuffer(0, tile.buffer, 0, values.byteLength)
				pass.setIndexBuffer(tile.buffer, 'uint16', values.byteLength)
				pass.drawIndexed(tile.waterCount)
			}

			pass.setPipeline(programs.propSolid)
			for (const part of masonry) part.mesh.draw(pass, part.bucket.buffer, part.bucket.total, 0)
			grove.oakWood.draw(pass, buckets.oak.buffer, buckets.oak.near, 0)
			grove.oakFar.draw(pass, buckets.oak.buffer, buckets.oak.total - buckets.oak.near, buckets.oak.near)
			grove.orchardWood.draw(pass, buckets.orchard.buffer, buckets.orchard.total, 0)
			grove.birchWood.draw(pass, buckets.birch.buffer, buckets.birch.total, 0)
			grove.pineWood.draw(pass, buckets.pine.buffer, buckets.pine.total, 0)
			grove.rockA.draw(pass, buckets.rockA.buffer, buckets.rockA.total, 0)
			grove.rockB.draw(pass, buckets.rockB.buffer, buckets.rockB.total, 0)
			grove.arch.draw(pass, buckets.arch.buffer, buckets.arch.total, 0)
			grove.bed.draw(pass, buckets.bed.buffer, buckets.bed.total, 0)
			grove.column.draw(pass, buckets.column.buffer, buckets.column.total, 0)
			grove.ruin.draw(pass, buckets.ruin.buffer, buckets.ruin.total, 0)
			grove.ring.draw(pass, buckets.ring.buffer, buckets.ring.total, 0)

			if (wind.visible) {
				pass.setPipeline(programs.guide)
				pass.draw(6 * 36, 9)
			}
			pass.setPipeline(programs.streamer)
			pass.setVertexBuffer(0, buckets.ring.buffer)
			pass.draw(28 * 5 * 6 * 2, buckets.ring.total)
			pass.setPipeline(programs.propLeaf)
			grove.oakLeaf.draw(pass, buckets.oak.buffer, buckets.oak.total, 0)
			grove.orchardLeaf.draw(pass, buckets.orchard.buffer, buckets.orchard.total, 0)
			grove.birchLeaf.draw(pass, buckets.birch.buffer, buckets.birch.total, 0)
			grove.pineLeaf.draw(pass, buckets.pine.buffer, buckets.pine.total, 0)

			pass.setIndexBuffer(order, 'uint16')
			pass.setPipeline(programs.crown)
			pass.setVertexBuffer(0, buckets.crowns.buffer)
			pass.drawIndexed(crownCount, buckets.crowns.total, crownStart)
			// Six fans at the boots; the persistent stamp alone on distant tiles.
			drawTiles(pass, programs.blade, grassNear, 72)
			drawTiles(pass, programs.blade, grassMid, 48)
			drawTiles(pass, programs.blade, grassFar, 24)
		},
		shadow(
			pass: GPURenderPassEncoder,
			earth: GPURenderPipeline,
			propSolid: GPURenderPipeline,
			propLeaf: GPURenderPipeline
		) {
			pass.setIndexBuffer(order, 'uint16')
			drawTiles(pass, earth, shade, 0)

			pass.setPipeline(propSolid)
			for (const part of masonry) part.mesh.draw(pass, part.bucket.buffer, part.bucket.near, 0)
			grove.oakWood.draw(pass, buckets.oak.buffer, buckets.oak.near, 0)
			grove.orchardWood.draw(pass, buckets.orchard.buffer, buckets.orchard.near, 0)
			grove.birchWood.draw(pass, buckets.birch.buffer, buckets.birch.near, 0)
			grove.pineWood.draw(pass, buckets.pine.buffer, buckets.pine.near, 0)
			grove.rockA.draw(pass, buckets.rockA.buffer, buckets.rockA.near, 0)
			grove.rockB.draw(pass, buckets.rockB.buffer, buckets.rockB.near, 0)
			grove.arch.draw(pass, buckets.arch.buffer, buckets.arch.near, 0)
			grove.bed.draw(pass, buckets.bed.buffer, buckets.bed.near, 0)
			grove.column.draw(pass, buckets.column.buffer, buckets.column.near, 0)
			grove.ruin.draw(pass, buckets.ruin.buffer, buckets.ruin.near, 0)

			pass.setPipeline(propLeaf)
			grove.oakLeaf.draw(pass, buckets.oak.buffer, buckets.oak.near, 0)
			grove.orchardLeaf.draw(pass, buckets.orchard.buffer, buckets.orchard.near, 0)
			grove.birchLeaf.draw(pass, buckets.birch.buffer, buckets.birch.near, 0)
			grove.pineLeaf.draw(pass, buckets.pine.buffer, buckets.pine.near, 0)
		},
		spray(pass: GPURenderPassEncoder, program: GPURenderPipeline) {
			if (sprayCount.n <= 0) return
			pass.setPipeline(program)
			pass.setVertexBuffer(0, sprayBuf)
			pass.draw(4, sprayCount.n)
		},
		step(x: number, z: number, view: Float32Array, journey: Journey) {
			for (const batch of [terrain, rivers, grassNear, grassMid, grassFar, shade]) batch.length = 0
			for (const b of allBuckets) b.reset()
			sprayCount.n = 0
			eye.tick += 1
			eye.x = x
			eye.z = z
			function visible(u: number, v: number, r: number) {
				const dx = u - x
				const dz = v - z
				const depth = f32(view, 3) * dx + f32(view, 11) * dz
				const side = f32(view, 0) * dx + f32(view, 8) * dz
				return (
					depth + r > -10 &&
					Math.abs(side) <= depth + r * (1 + Math.hypot(f32(view, 0), f32(view, 8))) + 14 + Math.abs(f32(view, 7)) * 120
				)
			}
			wind.step(journey, country, eye, (site, d, lit) => {
				const near = d < 77
				const a = Math.floor(site.x / FIELD)
				const b = Math.floor(site.z / FIELD)
				if (!near && !visible(site.x, site.z, 34)) return
				const field = country.field(a, b)
				for (const item of field.features) addMasonry(item, {lit, near})
			})
			engine.meter.mark(Step.Props)
			const i = Math.floor(x / (SIDE * ROOT))
			const j = Math.floor(z / (SIDE * ROOT))
			forRange(i - RANGE, Number.increment(i + RANGE), a =>
				forRange(j - RANGE, Number.increment(j + RANGE), b => patch(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, visible))
			)
			engine.meter.mark(Step.Terrain)

			if (larger(Math.abs(x), Math.abs(z)) < 190) limestone(buckets.bed)
			const u = Math.floor(x / FIELD)
			const v = Math.floor(z / FIELD)
			Array.forEach(FIELD_OFFSETS, offset => {
				const a = u + offset.da
				const b = v + offset.db
				const d = distance(a * FIELD, b * FIELD, FIELD)
				if (d > 280) return
				const near = d < 52
				if (!near && !visible(a * FIELD + 20, b * FIELD + 20, 38)) {
					// What stands in a field nobody has surveyed yet is not counted: that would build it.
					engine.meter.add(Count.PropsCulled, country.surveyed(a, b)?.features.length ?? 0)
					return
				}
				const field = country.field(a, b)
				const site = country.map.gorgeAt(a * FIELD + 20, b * FIELD + 20)
				if (Predicate.isNotUndefined(site) && Math.floor(site.x / FIELD) === a && Math.floor(site.z / FIELD) === b) {
					ledges(buckets, site, {near})
				}
				// Gate piers come in pairs on either bank, straddling a walkable
				// causeway. The separate arch springs from the existing capitals.
				const piers = Array.filter(field.features, item => item.solid.name === 'column' && item.solid.half.x === 0.4)
				Array.forEach(piers, (pier, index) => {
					if (index % 2 !== 0) return
					const other = piers[Number.increment(index)]?.solid
					if (Predicate.isUndefined(other)) return
					const axis = pier.solid.axes[0]
					buckets.arch.add(
						[
							(pier.solid.centre.x + other.centre.x) / 2,
							smaller(pier.solid.y1, other.y1) - 0.02,
							(pier.solid.centre.z + other.centre.z) / 2,
							1,
							1,
							1,
							1,
							pier.seed,
							axis.x,
							axis.z,
							0,
							0
						],
						{near}
					)
				})

				for (const item of field.features) {
					if (Predicate.isUndefined(field.site) && item.solid.name === 'lantern') addMasonry(item, {lit: true, near})
					addSolidInstance(buckets, item, country.map.read(item.solid.centre.x, item.solid.centre.z, 'snow'), {near})
				}
			})
			// Emit directly from the same wet vertices that paint the impact foam.
			for (const tile of rivers) {
				const available = sprayData.length - sprayCount.n * 4
				if (available === 0) break
				const emit = tile.foam.length > available ? Array.take(tile.foam, available) : tile.foam
				sprayData.set(emit, sprayCount.n * 4)
				sprayCount.n += emit.length / 4
			}

			for (const b of allBuckets) {
				b.flush(device.queue)
				engine.meter.add(Count.PropsDrawn, b.total)
				engine.meter.add(Count.PropsDropped, b.dropped)
			}
			if (sprayCount.n > 0) device.queue.writeBuffer(sprayBuf, 0, sprayData, 0, sprayCount.n * 4)
			engine.meter.mark(Step.Props)

			MutableHashMap.forEach(cache, (slot, key) => {
				if (eye.tick - slot.last > 120) {
					MutableHashMap.remove(cache, key)
					bank[bank.length] = slot
					engine.meter.add(Count.TilesEvicted, 1)
				}
			})
			engine.meter.keeps({live: MutableHashMap.size(cache), spare: bank.length})
			engine.meter.mark(Step.Terrain)
			return larger(Math.abs(x), Math.abs(z)) < 190
		}
	}
}

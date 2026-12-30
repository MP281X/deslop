import {Array, MutableHashMap, Number, Option, Order, Predicate, Record, Struct, pipe} from 'effect'

import type {Engine} from './engine.ts'
import type {GroveKit} from './grove.ts'

import type {Country, Feature} from '#rules/country.ts'
import {f32, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Way} from '#rules/solid.ts'
import {FIELD, PITCH, scatter} from '#rules/watershed.ts'

// Every child covers exactly one quarter of a parent's samples. Odd
// vertices move onto the parent's diagonal before the coarser tile replaces
// them. Both sides of a boundary use global lattice coordinates, even at -1.
const CELLS = 25
const STRIDE = 12
const PLOT = 16
const GRID = 26 * 26
const ROOT = 16
const SIDE = CELLS * PITCH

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
	distance: number
	first: number
	readonly foam: readonly number[]
	last: number
	readonly waterCount: number
}
type View = (x: number, z: number, r: number) => boolean

class PropBucket {
	readonly buffer: GPUBuffer
	readonly data: Float32Array
	readonly farData: Float32Array
	nearCount = 0
	farCount = 0
	near = 0
	total = 0

	constructor(engine: Engine) {
		this.data = new Float32Array(2048 * STRIDE)
		this.farData = new Float32Array(2048 * STRIDE)
		this.buffer = engine.device.createBuffer({
			size: this.data.byteLength,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
		engine.stats.addBuffer(this.buffer.size)
	}

	reset() {
		this.nearCount = 0
		this.farCount = 0
	}

	add(values: readonly number[], options: {readonly near: boolean}) {
		if (options.near) {
			if (this.nearCount >= 2048) return
			this.data.set(values, this.nearCount * STRIDE)
			this.nearCount += 1
		} else {
			if (this.farCount >= 2048) return
			this.farData.set(values, this.farCount * STRIDE)
			this.farCount += 1
		}
	}

	flush(queue: GPUQueue) {
		const keepFar = Number.min(this.farCount, 2048 - this.nearCount)
		if (keepFar > 0) {
			this.data.set(this.farData.subarray(0, keepFar * STRIDE), this.nearCount * STRIDE)
		}
		this.near = this.nearCount
		this.total = this.nearCount + keepFar
		if (this.total > 0) queue.writeBuffer(this.buffer, 0, this.data, 0, this.total * STRIDE)
	}

	destroy(engine: Engine) {
		this.buffer.destroy()
		engine.stats.addBuffer(-this.buffer.size)
	}
}

type PropBuckets = {
	readonly birch: PropBucket
	readonly column: PropBucket
	readonly lantern: PropBucket
	readonly oak: PropBucket
	readonly orchard: PropBucket
	readonly pine: PropBucket
	readonly rockA: PropBucket
	readonly rockB: PropBucket
	readonly ruin: PropBucket
	readonly timber: PropBucket
}

function treeTarget(buckets: PropBuckets, name: string) {
	if (name === 'pine') return {bucket: buckets.pine, kind: 4, spreadMax: 0.9, spreadMin: 0.68}
	if (name === 'orchard') return {bucket: buckets.orchard, kind: 5, spreadMax: 0.84, spreadMin: 0.62}
	if (name === 'birch') return {bucket: buckets.birch, kind: 6, spreadMax: 1.04, spreadMin: 0.78}
	return {bucket: buckets.oak, kind: 3, spreadMax: 1.32, spreadMin: 1.02}
}

function addTimberOrLantern(buckets: PropBuckets, item: Feature, snow: number, options: {readonly near: boolean}) {
	const ax = Option.match(item.pier, {onNone: () => item.solid.axes[2].z, onSome: pier => Math.cos(pier.angle)})
	const az = Option.match(item.pier, {onNone: () => -item.solid.axes[2].x, onSome: pier => Math.sin(pier.angle)})
	const tallPier = Option.exists(item.pier, Struct.get('lantern'))
	const lift = tallPier ? 0.62 : 0
	// Rails pitch about the transverse axis. Use local half-height,
	// not the vertical extent of the tilted collision box.
	buckets.timber.add(
		[
			item.solid.centre.x,
			item.solid.centre.y + lift,
			item.solid.centre.z,
			item.solid.name === 'rail' ? 8 : 1,
			item.solid.half.x,
			item.solid.half.y + lift,
			item.solid.half.z,
			item.seed,
			ax,
			az,
			snow,
			item.solid.name === 'pier' ? 1 : item.solid.axes[0].y
		],
		options
	)
	if (!tallPier) return
	const y1 = item.solid.y1 + lift * 2
	buckets.timber.add(
		[
			item.solid.centre.x - az * 0.22,
			y1 - 0.06,
			item.solid.centre.z + ax * 0.22,
			1,
			0.055,
			0.05,
			0.34,
			item.seed,
			ax,
			az,
			snow,
			0
		],
		options
	)
	buckets.lantern.add(
		[
			item.solid.centre.x - az * 0.44,
			y1 - 0.34,
			item.solid.centre.z + ax * 0.44,
			1,
			0.18,
			0.26,
			0.18,
			item.seed,
			ax,
			az,
			0,
			0
		],
		options
	)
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
	if (item.solid.name === 'column') {
		buckets.column.add(
			[
				item.solid.centre.x,
				item.solid.centre.y,
				item.solid.centre.z,
				2,
				item.solid.half.x * 1.15,
				item.solid.half.y,
				item.solid.half.z * 1.15,
				item.seed,
				axis.x,
				axis.z,
				snow,
				0
			],
			options
		)
		return
	}
	if (item.solid.name === 'ruin' || item.solid.name === 'causeway') {
		buckets.ruin.add(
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
		return
	}
	addTimberOrLantern(buckets, item, snow, options)
}

export function elevation(country: Country, values: Float32Array, x: number, z: number, step: number) {
	const way = new Way()
	const state = {foam: Array.empty<number>(), wet: false}
	// A field spans two whole tiles. Only the finest tiles carry meadow instances.
	const decks =
		step === 1
			? Array.filter(
					country.field(Math.floor((x * PITCH) / FIELD), Math.floor((z * PITCH) / FIELD)).features,
					f => f.solid.name === 'timber' || f.solid.name === 'causeway'
				)
			: []
	forRange(0, GRID, k => {
		const i = x + (k % 26) * step
		const j = z + Math.floor(k / 26) * step
		const a = i - step * 2 * Math.floor(i / (step * 2))
		const b = j - step * 2 * Math.floor(j / (step * 2))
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
		const impact = smooth(plunge / (span * 0.5), 0.13, 1.12) * (1 - smooth(ahead / (span * 0.5), 0.05, 0.72))
		const u = i * PITCH
		const v = j * PITCH
		if (impact > 0.58 && point.water > point.bed + 0.08 && step <= 2 && k % 26 < CELLS && k < GRID - 26) {
			const at = state.foam.length
			state.foam[at] = u
			state.foam[Number.increment(at)] = point.water
			state.foam[at + 2] = v
			state.foam[at + 3] = scatter(i, j, country.map.seed)
		}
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
				Math.hypot(wx, wz),
				east.bed - point.bed,
				south.bed - point.bed,
				country.map.node(i + step, j + step).bed - point.bed,
				covered ? -1 : impact
			],
			k * PLOT
		)
	})
	return state
}

export type HighlandsPrograms = {
	readonly blade: GPURenderPipeline
	readonly earth: GPURenderPipeline
	readonly propLeaf: GPURenderPipeline
	readonly propSolid: GPURenderPipeline
	readonly river: GPURenderPipeline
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
	const indices = new Uint16Array(terrainCount + 72)
	forRange(0, 72, k => {
		const start = k - (k % 12)
		const corner = [0, 1, 2, 1, 4, 2, 2, 4, 8, 4, 10, 8][k % 12] ?? 0
		indices[terrainCount + k] = k < 12 ? k : start + corner
	})
	forRange(0, CELLS * CELLS, k => {
		const i = k + Math.floor(k / CELLS)
		indices.set([i, i + 26, i + 27, i, i + 27, Number.increment(i)], k * 6)
	})
	const order = device.createBuffer({size: indices.byteLength, usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST})
	device.queue.writeBuffer(order, 0, indices)
	engine.stats.addBuffer(order.size)

	const buckets: PropBuckets = {
		birch: new PropBucket(engine),
		column: new PropBucket(engine),
		lantern: new PropBucket(engine),
		oak: new PropBucket(engine),
		orchard: new PropBucket(engine),
		pine: new PropBucket(engine),
		rockA: new PropBucket(engine),
		rockB: new PropBucket(engine),
		ruin: new PropBucket(engine),
		timber: new PropBucket(engine)
	}
	const allBuckets = Record.values(buckets)

	const sprayData = new Float32Array(160 * 4)
	const sprayBuf = device.createBuffer({
		size: sprayData.byteLength,
		usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
	})
	engine.stats.addBuffer(sprayBuf.size)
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
		if (d > 720) return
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
						size: values.byteLength + water.byteLength,
						usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX
					})
				if (Predicate.isUndefined(spare)) engine.stats.addBuffer(buffer.size)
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
		if (!visible(a + size / 2, b + size / 2, size * 0.72)) return
		terrain[terrain.length] = tile
		tile.distance = d
		if (tile.waterCount > 0) rivers[rivers.length] = tile
		if (step !== 1 || d >= 42) return
		// Submit only rows within the farthest fan's reach. Keep the
		// original instance index so deck exclusions and seams stay put.
		// Subtract the tile origin first so adding the reach in world
		// coordinates can't round a just-visible row out of the range.
		const localZ = eye.z - b
		const start = larger(0, Math.floor((localZ - 42) / PITCH))
		const end = smaller(CELLS, Math.ceil((localZ + 42) / PITCH))
		tile.first = start * 26
		tile.count = Number.decrement((end - start) * 26)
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
			else pass.drawIndexed(vertices, tile.count, terrainCount, 0, tile.first)
		}
	}

	return {
		destroy() {
			for (const tile of [...bank, ...MutableHashMap.values(cache)]) {
				tile.buffer.destroy()
				engine.stats.addBuffer(-tile.buffer.size)
			}
			for (const b of allBuckets) b.destroy(engine)
			sprayBuf.destroy()
			engine.stats.addBuffer(-sprayBuf.size)
			order.destroy()
			engine.stats.addBuffer(-order.size)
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
			grove.oakWood.draw(pass, buckets.oak.buffer, buckets.oak.total)
			grove.orchardWood.draw(pass, buckets.orchard.buffer, buckets.orchard.total)
			grove.birchWood.draw(pass, buckets.birch.buffer, buckets.birch.total)
			grove.pineWood.draw(pass, buckets.pine.buffer, buckets.pine.total)
			grove.rockA.draw(pass, buckets.rockA.buffer, buckets.rockA.total)
			grove.rockB.draw(pass, buckets.rockB.buffer, buckets.rockB.total)
			grove.column.draw(pass, buckets.column.buffer, buckets.column.total)
			grove.ruin.draw(pass, buckets.ruin.buffer, buckets.ruin.total)
			grove.timber.draw(pass, buckets.timber.buffer, buckets.timber.total)
			grove.lantern.draw(pass, buckets.lantern.buffer, buckets.lantern.total)

			pass.setPipeline(programs.propLeaf)
			grove.oakLeaf.draw(pass, buckets.oak.buffer, buckets.oak.total)
			grove.orchardLeaf.draw(pass, buckets.orchard.buffer, buckets.orchard.total)
			grove.birchLeaf.draw(pass, buckets.birch.buffer, buckets.birch.total)
			grove.pineLeaf.draw(pass, buckets.pine.buffer, buckets.pine.total)

			pass.setIndexBuffer(order, 'uint16')
			// Grouped painterly brush-fan grass tiers (6 / 4 / 2 stamped fans per cell, smooth distance fade).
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
			grove.oakWood.draw(pass, buckets.oak.buffer, buckets.oak.near)
			grove.orchardWood.draw(pass, buckets.orchard.buffer, buckets.orchard.near)
			grove.birchWood.draw(pass, buckets.birch.buffer, buckets.birch.near)
			grove.pineWood.draw(pass, buckets.pine.buffer, buckets.pine.near)
			grove.rockA.draw(pass, buckets.rockA.buffer, buckets.rockA.near)
			grove.rockB.draw(pass, buckets.rockB.buffer, buckets.rockB.near)
			grove.column.draw(pass, buckets.column.buffer, buckets.column.near)
			grove.ruin.draw(pass, buckets.ruin.buffer, buckets.ruin.near)
			grove.timber.draw(pass, buckets.timber.buffer, buckets.timber.near)

			pass.setPipeline(propLeaf)
			grove.oakLeaf.draw(pass, buckets.oak.buffer, buckets.oak.near)
			grove.orchardLeaf.draw(pass, buckets.orchard.buffer, buckets.orchard.near)
			grove.birchLeaf.draw(pass, buckets.birch.buffer, buckets.birch.near)
			grove.pineLeaf.draw(pass, buckets.pine.buffer, buckets.pine.near)
		},
		spray(pass: GPURenderPassEncoder, program: GPURenderPipeline) {
			if (sprayCount.n <= 0) return
			pass.setPipeline(program)
			pass.setVertexBuffer(0, sprayBuf)
			pass.draw(4, sprayCount.n)
		},
		step(x: number, z: number, view: Float32Array) {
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
			const i = Math.floor(x / (SIDE * ROOT))
			const j = Math.floor(z / (SIDE * ROOT))
			forRange(i - 3, i + 4, a => forRange(j - 3, j + 4, b => patch(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, visible)))

			const u = Math.floor(x / FIELD)
			const v = Math.floor(z / FIELD)
			Array.forEach(FIELD_OFFSETS, offset => {
				const a = u + offset.da
				const b = v + offset.db
				const d = distance(a * FIELD, b * FIELD, FIELD)
				if (d > 280) return
				const near = d < 52
				if (!near && !visible(a * FIELD + 20, b * FIELD + 20, 38)) return
				for (const item of country.field(a, b).features) {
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

			for (const b of allBuckets) b.flush(device.queue)
			if (sprayCount.n > 0) device.queue.writeBuffer(sprayBuf, 0, sprayData, 0, sprayCount.n * 4)

			MutableHashMap.forEach(cache, (slot, key) => {
				if (eye.tick - slot.last > 120) {
					MutableHashMap.remove(cache, key)
					bank[bank.length] = slot
				}
			})
			return larger(Math.abs(x), Math.abs(z)) < 190
		}
	}
}

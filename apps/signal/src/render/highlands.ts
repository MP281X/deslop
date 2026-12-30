import {Array, Function, Number, Option, Order, Predicate, Record, Struct, pipe} from 'effect'

import type {Engine, Journey} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {Count, Held} from './meter.ts'
import type {Staging} from './props.ts'
import type {Seed} from './terrain-worker.ts'
import {CELLS, ROOT, SIDE, TERRAIN_COUNT, TILE_BYTES, VERTICES, triangleOrder} from './terrain.ts'
import type {Baked, PlotRequest} from './terrain.ts'

import {BEDS} from '#rules/cliffs.ts'
import type {Country} from '#rules/country.ts'
import {f32, forRange, larger, smaller} from '#rules/math.ts'
import {KIT} from '#rules/sites.ts'
import type {Site} from '#rules/watershed.ts'
import {FIELD, PITCH, scatter} from '#rules/watershed.ts'
import {Step} from '#stage/watch.ts'

// Every child covers exactly one quarter of a parent's samples. Odd
// vertices move onto the parent's diagonal before the coarser tile replaces
// them. Both sides of a boundary use global lattice coordinates, even at -1.
const STRIDE = 12
// Last persistent roots fade at this radius.
const MEADOW = 268
const HORIZON = 720
// Reserve angular headroom even at the far edge. Fixed metre padding
// alone is exhausted within a few degrees on the outermost ring.
const TURN = 0.4
const RANGE = Math.ceil((HORIZON + 8) / (SIDE * ROOT))

const byDistance = Order.mapInput(Number.Order, (tile: Tile) => tile.distance)
const byRing = Order.mapInput(
	Number.Order,
	(offset: {readonly da: number; readonly db: number}) => offset.da * offset.da + offset.db * offset.db
)

// Two-level grid, traversed in near-to-far blocks. Reject a block
// before looking at any of its nine fields, regardless of occupancy.
function offsets(side: number) {
	const half = Math.floor(side / 2)
	return pipe(
		Array.range(0, Number.decrement(side * side)),
		Array.map(k => ({da: (k % side) - half, db: Math.floor(k / side) - half})),
		Array.sort(byRing)
	)
}
const BLOCKS = offsets(7)
const FIELDS = offsets(3)

type Mesh = Extract<Baked, {readonly bytes: ArrayBuffer}>
type Slot = {
	busy: Option.Option<PlotRequest>
	guard: number
	readonly key: number
	last: number
	mesh: Option.Option<Mesh>
	props: Option.Option<Staging>
	step: number
	tile: Option.Option<Tile>
	want: number
	x: number
	z: number
}
type Tile = {
	readonly buffer: GPUBuffer
	count: number
	readonly crowns: Float32Array
	distance: number
	first: number
	readonly foam: readonly number[]
	readonly plots: GPUBindGroup
	readonly roots: Float32Array
	readonly waterCount: number
}
type View = (x: number, z: number, r: number) => boolean

class Grass {
	readonly ids = new Uint32Array(20 * 20 * CELLS * CELLS)
	n = 0
	clip(roots: Float32Array, view: Float32Array, eye: {readonly x: number; readonly z: number}) {
		const xx = f32(view, 0)
		const xy = f32(view, 4)
		const xz = f32(view, 8)
		const xt = f32(view, 12)
		const yx = f32(view, 1)
		const yy = f32(view, 5)
		const yz = f32(view, 9)
		const yt = f32(view, 13)
		const wx = f32(view, 3)
		const wy = f32(view, 7)
		const wz = f32(view, 11)
		const wt = f32(view, 15)
		// Retain a float32 cancellation margin; the shader still makes the
		// final decision, including at the band boundary kilometres from home.
		const pad = 0.01 + (Math.abs(eye.x) + Math.abs(eye.z)) * 0.000003 * (1 + Math.abs(xx) + Math.abs(xz) + Math.abs(yy))
		const side = 4 * (1 + Math.abs(xx) + Math.abs(xz)) + pad
		forRange(0, roots.length / 5, index => {
			const j = index * 5
			const x = f32(roots, j)
			const y = f32(roots, Number.increment(j))
			const z = f32(roots, j + 2)
			const reach = f32(roots, j + 4) + pad
			if ((x - eye.x) ** 2 + (z - eye.z) ** 2 > reach * reach) return
			const w = wx * x + wy * y + wz * z + wt
			if (
				w < -4 - pad ||
				Math.abs(xx * x + xy * y + xz * z + xt) > w + side ||
				Math.abs(yx * x + yy * y + yz * z + yt) > w + 12 + pad
			) {
				return
			}

			this.ids[this.n] = f32(roots, j + 3)
			this.n += 1
		})
	}
}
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
		const local = {d: Infinity, key: -1, x: heroX, y: 0, z: heroZ}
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
					local.y = site.y
					local.z = site.z
				}
			}
			if (d < 480) visit(site, d, lit)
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
		journey.frame.set([local.y + 1.46], 81)
		journey.frame.set([local.x, local.z, radius, local.key >= 0 ? 1 : 0], 84)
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

// A packet may straddle a field edge or contain many storeys. Clip
// individual distant stamps before upload, not the nearby shadow casters.
// Reuse the compacted runs until a plane moves beyond its safety margin.
class PropClip {
	private x = Infinity
	private z = Infinity
	private planes = Array.makeBy(4, () => ({w: 0, x: 0, y: 0, z: 0}))
	private next = Array.makeBy(4, () => ({w: 0, x: 0, y: 0, z: 0}))
	changed(view: Float32Array, x: number, z: number) {
		forRange(0, 4, i => {
			const p = this.next[i]
			if (Predicate.isUndefined(p)) return
			const row = i % 2
			const sign = i < 2 ? 1 : -1
			const a = f32(view, 3) + sign * f32(view, row)
			const b = f32(view, 7) + sign * f32(view, row + 4)
			const c = f32(view, 11) + sign * f32(view, row + 8)
			const scale = 1 / Math.hypot(a, b, c)
			p.x = a * scale
			p.y = b * scale
			p.z = c * scale
			p.w = (f32(view, 15) + sign * f32(view, row + 12)) * scale
		})
		const moved =
			Math.abs(x - this.x) + Math.abs(z - this.z) > 2 ||
			Array.some(this.next, (p, i) => {
				const old = this.planes[i]
				if (Predicate.isUndefined(old)) return true
				const dx = p.x - old.x
				const dz = p.z - old.z
				return (
					Math.abs(dx) > 0.02 ||
					Math.abs(dz) > 0.02 ||
					Math.abs(p.y - old.y) > 0.02 ||
					Math.abs(dx * this.x + dz * this.z + p.w - old.w) > 2
				)
			})
		if (moved) {
			this.x = x
			this.z = z
			const old = this.planes
			this.planes = this.next
			this.next = old
		}
		return moved
	}
	sees(words: Float32Array, i: number) {
		const x = f32(words, i)
		const y = f32(words, Number.increment(i))
		const z = f32(words, i + 2)
		const kind = f32(words, i + 3)
		const dx = x - this.x
		const dz = z - this.z
		// Non-masonry has zero scale beyond 282m in propTransform.
		if (kind < 8 && dx * dx + dz * dz > 285 * 285) return false
		// All kit parts except the spanning arch and suspended hoop fit
		// within 1.8 local units, including trunk fit. Allow for gusts too.
		if (kind === 1 || kind === 7) return true
		const radius =
			4 +
			2 * larger(f32(words, i + 4), larger(f32(words, i + 5), f32(words, i + 6))) +
			0.02 * (Math.abs(dx) + Math.abs(y) + Math.abs(dz))
		for (const p of this.planes) {
			if (p.x * x + p.y * y + p.z * z + p.w < -radius) return false
		}
		return true
	}
}

class PropBucket {
	buffer: GPUBuffer
	private data = new Float32Array(64 * STRIDE)
	private readonly engine: Engine
	culled = 0
	near = 0
	total = 0
	constructor(engine: Engine) {
		this.engine = engine
		this.buffer = this.allocate()
	}
	private allocate() {
		return this.engine.device.createBuffer({
			label: Held.Prop,
			size: 4 * 2 ** Math.ceil(Math.log2(larger(64 * STRIDE, this.total * STRIDE))),
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
	}
	add(words: Float32Array | readonly number[], lit = 1, clip: Option.Option<PropClip> = Option.none()) {
		const at = this.total * STRIDE
		const end = at + words.length
		if (end > this.data.length) {
			const next = new Float32Array(2 ** Math.ceil(Math.log2(end)))
			next.set(this.data)
			this.data = next
		}
		this.data.set(words, at)
		const bounds = Option.getOrUndefined(clip)
		if (Predicate.isNotUndefined(bounds) && words instanceof Float32Array) {
			forRange(0, words.length / STRIDE, index => {
				const start = index * STRIDE
				if (!bounds.sees(words, start)) {
					this.culled += 1
					return
				}
				const base = this.total * STRIDE
				const source = at + start
				if (base !== source) this.data.copyWithin(base, source, source + STRIDE)
				if (lit === 0) this.data[base + 11] = 0
				this.total += 1
			})
			return
		}
		if (lit === 0) {
			forRange(this.total, end / STRIDE, i => {
				this.data[i * STRIDE + 11] = 0
			})
		}
		this.total = end / STRIDE
	}
	flush() {
		if (this.buffer.size < this.total * STRIDE * 4) {
			this.destroy()
			this.buffer = this.allocate()
		}
		if (this.total > 0) this.engine.device.queue.writeBuffer(this.buffer, 0, this.data, 0, this.total * STRIDE)
	}
	destroy() {
		this.buffer.destroy()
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
			bucket.add([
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
			])
		})
	}
}

export type HighlandsPrograms = {
	readonly blade: GPURenderPipeline
	readonly crown: GPURenderPipeline
	readonly earth: GPURenderPipeline
	readonly guide: GPURenderPipeline
	readonly propDepth: GPURenderPipeline
	readonly propLeaf: GPURenderPipeline
	readonly propSolid: GPURenderPipeline
	readonly river: GPURenderPipeline
	readonly streamer: GPURenderPipeline
}

export function highlands(
	engine: Engine,
	country: Country,
	grove: GroveKit,
	grid: Int16Array,
	plotLayout: GPUBindGroupLayout,
	failed: () => void
) {
	const device = engine.device

	const bank = Array.empty<Tile>()
	const terrain = Array.empty<Tile>()
	const rivers = Array.empty<Tile>()
	const grassNear = Array.empty<Tile>()
	const grassMid = Array.empty<Tile>()
	const grassFar = Array.empty<Tile>()
	const shade = Array.empty<Tile>()
	const eye = {culled: 0, jump: false, tick: 0, x: 0, z: 0}

	// One index buffer for both meshes. Six unique corners per bent
	// stamp; the first stamp can instead be three independent petals.
	const indices = triangleOrder()
	const order = device.createBuffer({
		label: Held.Terrain,
		size: indices.byteLength,
		usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST
	})
	device.queue.writeBuffer(order, 0, indices)

	const buckets = {
		arch: new PropBucket(engine),
		bed: new PropBucket(engine),
		birch: new PropBucket(engine),
		column: new PropBucket(engine),
		oak: new PropBucket(engine),
		orchard: new PropBucket(engine),
		pine: new PropBucket(engine),
		ring: new PropBucket(engine),
		rockA: new PropBucket(engine),
		rockB: new PropBucket(engine),
		ruin: new PropBucket(engine)
	}
	const masonry = Array.map([...KIT.literals, ...BEDS.literals], name => ({
		bucket: new PropBucket(engine),
		mesh: grove[name]
	}))
	const allBuckets = [...Record.values(buckets), ...Array.map(masonry, Struct.get('bucket'))]
	const crowns = new PropBucket(engine)
	const canopy = {tiles: Array.empty<Tile>()}
	const trees = Array.empty<Tile>()
	const wind = new GuidingWind()
	const previous = {
		heroX: Infinity,
		heroZ: Infinity,
		ready: false,
		seals: Array.empty<number>(),
		view: new Float32Array(16)
	}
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

	// Each ring is at most 20 root tiles across (the two finer rings
	// span less). Direct addressing bounds storage even on repeated jumps.
	const slots: Slot[] = Array.makeBy(1200 + 32 * 32, key => ({
		busy: Option.none<PlotRequest>(),
		guard: 0,
		key,
		last: 0,
		mesh: Option.none<Mesh>(),
		props: Option.none<Staging>(),
		step: 0,
		tile: Option.none<Tile>(),
		want: 0,
		x: 0,
		z: 0
	}))
	const live = Array.empty<Slot>()
	const needed = Array.empty<Slot>()
	const ahead = Array.empty<Slot>()
	// CPU-only rotation reserve. Refresh its membership on travel, not
	// camera turns. Visible and forward requests always win the worker lanes.
	const rear = Array.empty<Slot>()
	const guard = {epoch: 0, opening: true, updated: 0, x: Infinity, z: Infinity}
	const queue = {next: 0, pre: 0, rear: 0}
	const seed: Seed = {grid, seed: country.map.seed}

	// Only current results allocate a GPU slot.
	class Lane {
		readonly jobs = Array.empty<PlotRequest>()
		readonly worker = this.open()
		send() {
			if (Array.isArrayNonEmpty(this.jobs)) return
			// Nine full tiles stay below 512 KiB of vertex/index payload.
			while (this.jobs.length < 9) {
				const slot = needed[queue.next] ?? ahead[queue.pre] ?? rear[queue.rear]
				if (Predicate.isUndefined(slot)) break
				if (queue.next < needed.length) queue.next += 1
				else if (queue.pre < ahead.length) queue.pre += 1
				else queue.rear += 1
				if (Option.isNone(slot.busy) && Option.isNone(slot.mesh) && Option.isNone(slot.props)) {
					const job = {key: slot.key, step: slot.step, x: slot.x, z: slot.z}
					slot.busy = Option.some(job)
					this.jobs[this.jobs.length] = job
				}
			}
			if (Array.isArrayNonEmpty(this.jobs)) this.worker.postMessage(this.jobs, {})
		}
		static upload(this: void, mesh: Mesh) {
			const index = Number.decrement(bank.length)
			const spare = bank[index]
			if (Predicate.isNotUndefined(spare)) {
				bank.length = index
				engine.meter.add(Count.TilesReused, 1)
			}
			const buffer =
				spare?.buffer ??
				device.createBuffer({
					label: Held.Terrain,
					size: TILE_BYTES,
					usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX + GPUBufferUsage.STORAGE
				})
			const plots =
				spare?.plots ??
				device.createBindGroup({entries: [{binding: 0, resource: {buffer, size: VERTICES}}], layout: plotLayout})
			device.queue.writeBuffer(buffer, 0, mesh.bytes, 0, VERTICES + 2 * (mesh.waterCount + (mesh.waterCount % 2)))
			return {
				buffer,
				count: 0,
				crowns: mesh.crowns,
				distance: 0,
				first: 0,
				foam: mesh.foam,
				plots,
				roots: mesh.roots,
				waterCount: mesh.waterCount
			}
		}
		private open() {
			const worker = new Worker(new URL('terrain-worker.ts', import.meta.url), {type: 'module'})
			worker.postMessage(seed, {})
			worker.addEventListener('message', (event: MessageEvent<readonly Baked[]>) => {
				Array.forEach(event.data, (mesh, i) => {
					const slot = slots[mesh.key]
					const job = this.jobs[i]
					if (Predicate.isUndefined(slot) || Predicate.isUndefined(job)) return
					if (Option.getOrUndefined(slot.busy) !== job) return
					slot.busy = Option.none()
					if (slot.last === eye.tick || slot.guard === guard.epoch) {
						if (Predicate.hasProperty(mesh, 'props')) {
							slot.props = Option.some(mesh.props)
						} else {
							slot.mesh = Option.some(mesh)
							engine.meter.add(Count.TilesGenerated, 1)
							if (slot.want === eye.tick) slot.tile = Option.some(Lane.upload(mesh))
						}
					}
				})
				this.jobs.length = 0
				this.send()
			})
			// The same scoped recovery as device loss tears down this whole pool.
			// Never spin up replacement workers against a missing module.
			worker.addEventListener('error', failed)
			worker.addEventListener('messageerror', failed)
			return worker
		}
	}
	const lanes = Array.makeBy(
		pipe(navigator.hardwareConcurrency, Number.decrement, Number.clamp({maximum: 4, minimum: 1})),
		() => new Lane()
	)
	function retire(slot: Slot) {
		Option.map(slot.tile, tile => {
			bank[bank.length] = tile
		})
	}
	const pool = {
		address(x: number, z: number, step: number) {
			const layer = (2 - Math.log2(larger(1, step))) * 400
			const period = step * CELLS
			const slot =
				step === 0
					? slots[1200 + (((x % 32) + 32) % 32) + 32 * (((z % 32) + 32) % 32)]
					: slots[layer + ((((x / period) % 20) + 20) % 20) + 20 * ((((z / period) % 20) + 20) % 20)]
			if (Predicate.isUndefined(slot)) return undefined
			if (slot.last === 0 && slot.guard === 0) live[live.length] = slot
			if (slot.x !== x || slot.z !== z || slot.step !== step) {
				retire(slot)
				slot.guard = 0
				slot.busy = Option.none()
				slot.last = 0
				slot.mesh = Option.none()
				slot.tile = Option.none()
				slot.props = Option.none()
				slot.x = x
				slot.z = z
				slot.step = step
			}
			return slot
		},
		guard(key: number) {
			const slot = slots[key]
			if (Predicate.isUndefined(slot)) return
			if (slot.guard === guard.epoch) return
			slot.guard = guard.epoch
			if (Option.isNone(slot.mesh) && Option.isNone(slot.props)) rear[rear.length] = slot
		}
	}
	function reserve(x: number, z: number, step: number, priority: readonly Slot[]) {
		const slot = pool.address(x, z, step)
		if (Predicate.isUndefined(slot)) return undefined
		if (priority === rear) {
			pool.guard(slot.key)
			return slot
		}
		slot.last = eye.tick
		if (priority === needed) slot.want = eye.tick
		// A padded-cone hit only warms CPU data. Do not write an entire
		// extra cone to the device on a sudden reversal.
		if (Option.isSome(slot.mesh)) {
			if (priority === needed && Option.isNone(slot.tile)) slot.tile = Option.map(slot.mesh, Lane.upload)
			return slot
		}
		if (Option.isNone(slot.props)) {
			if (priority === needed) needed[needed.length] = slot
			else ahead[ahead.length] = slot
		}
		return slot
	}

	// Each surviving root indexes its original immutable plot. No re-seeding,
	// no repacking 64-byte vertices and no per-blade draw calls.
	const grass = new Grass()
	const blades = device.createBuffer({
		label: Held.Terrain,
		size: grass.ids.byteLength,
		usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
	})

	const clip = new PropClip()
	const far = Option.some(clip)
	const selection = {changed: false, count: 0, cove: false, last: 0}
	const fields = Array.empty<{band: number; lit: number; near: number; props: Staging; site: number}>()
	function choose(a: number, b: number, near: number, lit: number, priority: readonly Slot[], band = -1) {
		const slot = reserve(a, b, 0, priority)
		if (priority === ahead || Predicate.isUndefined(slot)) return
		const props = Option.getOrUndefined(slot.props)
		if (Predicate.isUndefined(props)) return
		const at: number = selection.count
		selection.count += 1
		const site = band < 0 ? 1 : 0
		const prev = fields[at]
		if (prev?.props === props && prev.band === band && prev.near === near && prev.lit === lit && prev.site === site) {
			return
		}
		selection.changed = true
		fields[at] = {band, lit, near, props, site}
	}
	// Keep the last complete picture until every visible tile and shadow
	// caster of the replacement is resident. The game loop never waits.
	const plan = {
		blades(view: Float32Array) {
			grass.n = 0
			if (canopy.tiles.length !== trees.length || Array.some(trees, (tile, i) => canopy.tiles[i] !== tile)) {
				crowns.total = 0
				canopy.tiles = Array.copy(trees)
				for (const tile of trees) crowns.add(tile.crowns)
				crowns.flush()
			}
			for (const batch of [grassNear, grassMid, grassFar]) {
				for (const tile of batch) {
					tile.first = grass.n
					grass.clip(tile.roots, view, eye)
					tile.count = grass.n - tile.first
				}
			}
			if (grass.n > 0) device.queue.writeBuffer(blades, 0, grass.ids, 0, grass.n)
		},
		block(cx: number, cz: number, visible: View) {
			Array.forEach(FIELDS, offset => {
				const a = cx + offset.da
				const b = cz + offset.db
				const d = distance(a * FIELD, b * FIELD, FIELD)
				const near = d < 52
				if (d > 286 || (!near && !visible(a * FIELD + 20, b * FIELD + 20, 72 + d * TURN))) return
				const seen =
					d <= 280 &&
					a >= Math.floor(eye.x / FIELD) - 7 &&
					b >= Math.floor(eye.z / FIELD) - 7 &&
					(near || visible(a * FIELD + 20, b * FIELD + 20, 38))
				const outer = d < 156 ? 145 : 156
				const inner = near ? 0 : 52
				choose(a, b, near ? 1 : 0, 1, seen ? needed : ahead, d < 145 ? inner : outer)
			})
		},
		cove: false,
		dispatch() {
			const kept = {count: 0, tiles: 0}
			forRange(0, live.length, index => {
				const slot = live[index]
				if (Predicate.isUndefined(slot)) return
				if (slot.last !== eye.tick && (eye.jump || eye.tick - slot.last > 12)) {
					if (Option.isSome(slot.tile)) {
						retire(slot)
						slot.tile = Option.none()
						engine.meter.add(Count.TilesEvicted, 1)
					}
					if (slot.guard !== guard.epoch) {
						slot.guard = 0
						slot.busy = Option.none()
						slot.last = 0
						slot.mesh = Option.none()
						slot.props = Option.none()
						return
					}
				}
				if (Option.isSome(slot.tile)) kept.tiles += 1
				if (kept.count !== index) live.copyWithin(kept.count, index, Number.increment(index))
				kept.count += 1
			})
			live.length = kept.count
			// Reuse slots on this jump, not after a two-second grace period.
			const keep = Number.min(bank.length, needed.length + 8)
			forRange(keep, bank.length, index => {
				const tile = bank[index]
				if (Predicate.isNotUndefined(tile)) tile.buffer.destroy()
			})
			bank.length = keep
			engine.meter.keeps({live: kept.tiles, spare: keep})
			for (const lane of lanes) lane.send()
		},
		fields(x: number, z: number, visible: View) {
			const u = Math.floor(x / FIELD)
			const v = Math.floor(z / FIELD)
			for (const block of BLOCKS) {
				const cx = u + block.da * 3
				const cz = v + block.db * 3
				if (
					distance(Number.decrement(cx) * FIELD, Number.decrement(cz) * FIELD, FIELD * 3) < 52 ||
					visible(cx * FIELD + 20, cz * FIELD + 20, 244)
				) {
					this.block(cx, cz, visible)
				}
			}
		},
		leaf(x: number, z: number, step: number, d: number, mode: {readonly scout: boolean}, visible: View) {
			const preload = visible === Function.constTrue ? rear : ahead
			if (mode.scout) {
				reserve(x, z, step, preload)
				return
			}
			const size = step * SIDE
			const seen = preload !== rear && d <= HORIZON && visible(x * PITCH + size / 2, z * PITCH + size / 2, size * 0.72)
			this.submit(x, z, step, d, seen ? needed : preload)
		},
		props(view: Float32Array) {
			const cove: boolean = this.cove
			if (
				!clip.changed(view, eye.x, eye.z) &&
				!selection.changed &&
				selection.count === selection.last &&
				cove === selection.cove
			) {
				return
			}
			for (const bucket of allBuckets) {
				bucket.total = 0
				bucket.culled = 0
			}
			for (const tier of [1, 0]) {
				if (cove && tier === 1) limestone(buckets.bed)
				forRange(0, selection.count, k => {
					const item = fields[k]
					if (Predicate.isUndefined(item) || item.near !== tier) return
					for (const packet of item.props.packets) {
						if (packet.site === (item.site === 1) && item.band < packet.limit) {
							allBuckets[packet.index]?.add(packet.words, item.lit, tier === 0 ? far : Option.none())
						}
					}
				})
				if (tier === 1) for (const bucket of allBuckets) bucket.near = bucket.total
			}
			for (const bucket of allBuckets) bucket.flush()
			selection.last = selection.count
			selection.changed = false
			selection.cove = cove
		},
		spray() {
			// Emit directly from the same wet vertices that paint the impact foam.
			for (const tile of rivers) {
				const available = sprayData.length - sprayCount.n * 4
				if (available === 0) break
				const emit = tile.foam.length > available ? Array.take(tile.foam, available) : tile.foam
				sprayData.set(emit, sprayCount.n * 4)
				sprayCount.n += emit.length / 4
			}

			if (sprayCount.n > 0) device.queue.writeBuffer(sprayBuf, 0, sprayData, 0, sprayCount.n * 4)
		},
		submit(x: number, z: number, step: number, d: number, priority: readonly Slot[]) {
			// Request all four children before crossing the LOD boundary.
			if (step > 1 && d < step * SIDE * 1.65 + 6) {
				const preheat = priority === rear ? rear : ahead
				const half = step / 2
				const span = CELLS * half
				reserve(x, z, half, preheat)
				reserve(x + span, z, half, preheat)
				reserve(x, z + span, half, preheat)
				reserve(x + span, z + span, half, preheat)
			}
			if (priority === rear) {
				reserve(x, z, step, rear)
				return
			}
			const tile = Option.getOrUndefined(reserve(x, z, step, d < 48 ? needed : priority)?.tile ?? Option.none<Tile>())
			if (Predicate.isUndefined(tile)) return
			if (d < 48) shade[shade.length] = tile
			if (priority === ahead) {
				eye.culled += 1
				return
			}
			terrain[terrain.length] = tile
			tile.distance = d
			if (tile.waterCount > 0) rivers[rivers.length] = tile
			if (d >= MEADOW) return
			trees[trees.length] = tile
			const farBand = d < 28 ? grassMid : grassFar
			const band = d < 16 ? grassNear : farBand
			band[band.length] = tile
		}
	}
	const scene = {scout: false}
	const alternate = {scout: true}
	function patch(x: number, z: number, step: number, visible: View, mode: {readonly scout: boolean} = scene) {
		const size = step * SIDE
		const a = x * PITCH
		const b = z * PITCH
		const d = distance(a, b, size)
		if (d > HORIZON + 8) return
		// A padded cone keeps the next turn in flight; shadow casters are
		// needed behind the camera as well. Never descend a wholly rejected root.
		const cx = a + size / 2
		const cz = b + size / 2
		if (d >= 56 && !visible(cx, cz, size * 0.72 + 28 + d * TURN)) {
			eye.culled += 1
			return
		}
		const preload = visible === Function.constTrue ? rear : ahead
		const cove = plan.cove !== mode.scout && larger(a, b) <= 0 && smaller(a, b) >= -size
		if (step > 1 && (d < size * 1.65 || cove)) {
			if (!cove && d > size * 1.65 - 6) reserve(x, z, step, preload)
			const half = step * 0.5
			const next = x + CELLS * half
			const down = z + CELLS * half
			patch(x, z, half, visible, mode)
			patch(next, z, half, visible, mode)
			patch(x, down, half, visible, mode)
			patch(next, down, half, visible, mode)
			return
		}
		if (!cove) plan.leaf(x, z, step, d, mode, visible)
	}

	const rings = {
		survey(x: number, z: number, visible: View) {
			const shore = larger(Math.abs(x), Math.abs(z))
			plan.cove = shore < 190
			// The authored shore replaces four fine cells. Preheat the other
			// subdivision of their parents on either side of the changeover.
			if (guard.updated === eye.tick && Math.abs(shore - 190) < 14) {
				for (const a of [-CELLS * ROOT, 0]) {
					for (const b of [-CELLS * ROOT, 0]) patch(a, b, ROOT, Function.constTrue, alternate)
				}
			}
			const i = Math.floor(x / (SIDE * ROOT))
			const j = Math.floor(z / (SIDE * ROOT))
			forRange(i - RANGE, Number.increment(i + RANGE), a =>
				forRange(j - RANGE, Number.increment(j + RANGE), b => patch(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, visible))
			)

			if (guard.updated === eye.tick) {
				// Full turn support is a low-priority, bounded CPU cache. No
				// vertex buffer, texture, or bind group until a tile enters the cone.
				forRange(i - RANGE, Number.increment(i + RANGE), a =>
					forRange(j - RANGE, Number.increment(j + RANGE), b =>
						patch(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, Function.constTrue)
					)
				)
				const u = Math.floor(x / FIELD)
				const v = Math.floor(z / FIELD)
				forRange(u - 8, u + 9, a =>
					forRange(v - 8, v + 9, b => {
						if (distance(a * FIELD, b * FIELD, FIELD) <= 286) reserve(a, b, 0, rear)
					})
				)
			}
		}
	}
	function drawTiles(pass: GPURenderPassEncoder, program: GPURenderPipeline, tiles: readonly Tile[], vertices: number) {
		if (Array.isReadonlyArrayEmpty(tiles)) return
		pass.setPipeline(program)
		for (const tile of tiles) {
			if (vertices === 0) {
				pass.setVertexBuffer(0, tile.buffer, 0, VERTICES)
				pass.drawIndexed(TERRAIN_COUNT)
			} else if (tile.count > 0) {
				pass.setBindGroup(2, tile.plots)
				pass.drawIndexed(tile.distance >= 52 ? 12 : vertices, tile.count, TERRAIN_COUNT, 0, tile.first)
			}
		}
	}

	return {
		destroy() {
			for (const lane of lanes) lane.worker.terminate()
			for (const slot of live) Option.map(slot.tile, tile => tile.buffer.destroy())
			for (const tile of bank) tile.buffer.destroy()
			crowns.destroy()
			blades.destroy()
			for (const b of allBuckets) b.destroy()
			sprayBuf.destroy()
			order.destroy()
		},
		draw(pass: GPURenderPassEncoder, programs: HighlandsPrograms) {
			engine.meter.add(Count.TilesCulled, eye.culled)
			engine.meter.add(Count.TilesDrawn, terrain.length)
			engine.meter.add(Count.GrassDrawn, grass.n)
			engine.meter.add(
				Count.GrassCulled,
				(grassNear.length + grassMid.length + grassFar.length) * CELLS * CELLS - grass.n
			)
			for (const bucket of allBuckets) {
				engine.meter.add(Count.PropsDrawn, bucket.total)
				engine.meter.add(Count.PropsCulled, bucket.culled)
			}
			engine.meter.add(Count.PropsDrawn, crowns.total)
			// In layered settlements, let the nearest opaque walls reject
			// hidden fragments before terrain or building paint runs.
			if (Array.some(masonry, part => part.bucket.total >= 256)) {
				pass.setPipeline(programs.propDepth)
				for (const part of masonry) part.mesh.draw(pass, part.bucket.buffer, part.bucket.total, 0, part.bucket.near)
			}
			pass.setIndexBuffer(order, 'uint16')
			drawTiles(pass, programs.earth, Array.sort(terrain, byDistance), 0)
			pass.setPipeline(programs.river)
			for (const tile of rivers) {
				pass.setVertexBuffer(0, tile.buffer, 0, VERTICES)
				pass.setIndexBuffer(tile.buffer, 'uint16', VERTICES)
				pass.drawIndexed(tile.waterCount)
			}

			pass.setPipeline(programs.propSolid)
			for (const part of masonry) part.mesh.draw(pass, part.bucket.buffer, part.bucket.total, 0, part.bucket.near)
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
			if (buckets.ring.total > 0) {
				pass.setPipeline(programs.streamer)
				pass.setVertexBuffer(0, buckets.ring.buffer)
				pass.draw(28 * 5 * 6 * 2, buckets.ring.total)
			}
			pass.setPipeline(programs.propLeaf)
			grove.oakLeaf.draw(pass, buckets.oak.buffer, buckets.oak.total, 0, buckets.oak.near)
			grove.orchardLeaf.draw(pass, buckets.orchard.buffer, buckets.orchard.total, 0)
			grove.birchLeaf.draw(pass, buckets.birch.buffer, buckets.birch.total, 0)
			grove.pineLeaf.draw(pass, buckets.pine.buffer, buckets.pine.total, 0, buckets.pine.near)

			pass.setIndexBuffer(order, 'uint16')
			pass.setPipeline(programs.crown)
			pass.setVertexBuffer(0, crowns.buffer)
			pass.drawIndexed(12 * 12 * 6, crowns.total, TERRAIN_COUNT + 72)
			pass.setVertexBuffer(0, blades)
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

		stationary(heroX: number, heroZ: number, x: number, z: number, seals: readonly number[], view: Float32Array) {
			return (
				previous.ready &&
				eye.x === x &&
				eye.z === z &&
				heroX === previous.heroX &&
				heroZ === previous.heroZ &&
				previous.seals.length === seals.length &&
				Array.every(seals, (seal, index) => previous.seals[index] === seal) &&
				view.every((word, index) => word === previous.view[index])
			)
		},
		step(x: number, z: number, view: Float32Array, journey: Journey) {
			const heroX = journey.state.hero?.[0] ?? x
			const heroZ = journey.state.hero?.[2] ?? z
			const seals = journey.state.seals ?? []
			if (this.stationary(heroX, heroZ, x, z, seals, view)) {
				wind.step(journey, country, eye, Function.constVoid)
				return true
			}
			previous.ready = false
			for (const batch of [terrain, trees, rivers, grassNear, grassMid, grassFar, shade]) batch.length = 0
			selection.count = 0
			eye.culled = 0
			sprayCount.n = 0
			eye.tick += 1
			needed.length = 0
			ahead.length = 0
			queue.next = 0
			queue.pre = 0
			eye.jump = Math.abs(x - eye.x) + Math.abs(z - eye.z) > FIELD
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
			const travel = Math.abs(x - guard.x) + Math.abs(z - guard.z) > 4
			if (travel) {
				guard.x = x
				guard.z = z
				guard.epoch += 1
				guard.updated = eye.tick
				rear.length = 0
				queue.rear = 0
			}
			if (eye.jump) guard.opening = true
			wind.step(journey, country, eye, (site, d, lit) => {
				if (travel) reserve(Math.floor(site.x / FIELD), Math.floor(site.z / FIELD), 0, rear)
				const near = d < 77
				if (!near && !visible(site.x, site.z, 70 + d * TURN)) return
				choose(
					Math.floor(site.x / FIELD),
					Math.floor(site.z / FIELD),
					near ? 1 : 0,
					lit ? 1 : 0,
					near || (d < 470 && visible(site.x, site.z, 34)) ? needed : ahead
				)
			})
			engine.meter.mark(Step.Props)
			rings.survey(x, z, visible)
			engine.meter.mark(Step.Terrain)
			plan.fields(x, z, visible)
			plan.dispatch()
			if (
				Array.isArrayNonEmpty(needed) ||
				(guard.opening && (queue.rear < rear.length || Array.some(lanes, lane => Array.isArrayNonEmpty(lane.jobs))))
			) {
				return false
			}
			guard.opening = false
			previous.ready = true
			previous.heroX = heroX
			previous.heroZ = heroZ
			previous.seals.length = seals.length
			Array.forEach(seals, (seal, index) => {
				previous.seals[index] = seal
			})
			previous.view.set(view)
			plan.blades(view)
			engine.meter.mark(Step.Terrain)
			plan.props(view)
			plan.spray()
			engine.meter.mark(Step.Props)
			return true
		}
	}
}

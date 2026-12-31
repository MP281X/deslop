// Which pieces of the land are here. Workers bake them; only what this picture draws is given a buffer.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {Count, Held} from './meter.ts'
import type {Meter} from './meter.ts'
import type {Seed} from './terrain-worker.ts'
import {CELLS, TILE_BYTES, VERTICES} from './terrain.ts'
import type {Baked, PlotRequest} from './terrain.ts'

import {forRange} from '#rules/math.ts'

// Each ring is at most 20 root tiles across, and the props reach 32 fields. Direct addressing bounds storage even on
// repeated jumps.
const RINGS = 1200
const FIELDS = 32
// Pictures a piece out of sight keeps its buffer.
const GRACE = 12
// Nine full tiles stay below 512 KiB of vertices and indices.
const BATCH = 9

type Mesh = Extract<Baked, {readonly bytes: ArrayBuffer}>
export type Tile = {
	readonly buffer: GPUBuffer
	// Of each blade: fewer the farther the tile.
	corners: number
	count: number
	readonly crowns: Float32Array
	distance: number
	first: number
	readonly foam: readonly number[]
	readonly plots: GPUBindGroup
	readonly roots: Float32Array
	readonly waterCount: number
}

export class Piece {
	readonly key: number
	baked = Option.none<Baked>()
	busy = Option.none<PlotRequest>()
	tile = Option.none<Tile>()
	// The last survey that reached it, and the last whose picture draws it.
	seen = 0
	drawn = 0
	// The last turn guard it belongs to.
	held = 0
	x = 0
	z = 0
	step = 0

	constructor(key: number) {
		this.key = key
	}

	is(x: number, z: number, step: number) {
		return this.x === x && this.z === z && this.step === step
	}

	clear() {
		this.baked = Option.none()
		this.busy = Option.none()
		this.tile = Option.none()
		this.seen = 0
		this.held = 0
	}

	becomes(x: number, z: number, step: number) {
		this.clear()
		this.x = x
		this.z = z
		this.step = step
	}

	// What a worker has to bake, unless it is here or on its way.
	ask() {
		if (Option.isSome(this.baked) || Option.isSome(this.busy)) return Option.none<PlotRequest>()
		this.busy = Option.some({key: this.key, step: this.step, x: this.x, z: this.z})
		return this.busy
	}
}

export class Queue {
	private readonly pieces = Array.empty<Piece>()
	private next = 0
	add(piece: Piece) {
		this.pieces[this.pieces.length] = piece
	}
	clear() {
		this.pieces.length = 0
		this.next = 0
	}
	get empty() {
		return Array.isArrayEmpty(this.pieces)
	}
	get length() {
		return this.pieces.length
	}
	take() {
		const piece = this.pieces[this.next]
		if (Predicate.isNotUndefined(piece)) this.next += 1
		return piece
	}
}

// One worker and what it bakes just now.
class Lane {
	private readonly jobs = Array.empty<PlotRequest>()
	private readonly pieces: Pieces
	private readonly worker: Worker

	constructor(pieces: Pieces, seed: Seed, failed: () => void) {
		this.pieces = pieces
		this.worker = new Worker(new URL('terrain-worker.ts', import.meta.url), {type: 'module'})
		this.worker.postMessage(seed, {})
		this.worker.addEventListener('message', (event: MessageEvent<readonly Baked[]>) => {
			Array.forEach(event.data, (baked, i) => {
				const job = this.jobs[i]
				if (Predicate.isNotUndefined(job)) pieces.keep(job, baked)
			})
			this.jobs.length = 0
			this.send()
		})
		// Never another worker against a missing module: the page recovers as it does from lost graphics.
		this.worker.addEventListener('error', failed)
		this.worker.addEventListener('messageerror', failed)
	}

	send() {
		if (Array.isArrayNonEmpty(this.jobs)) return
		while (this.jobs.length < BATCH) {
			const piece = this.pieces.next()
			if (Predicate.isUndefined(piece)) break
			Option.map(piece.ask(), job => {
				this.jobs[this.jobs.length] = job
			})
		}
		if (Array.isArrayNonEmpty(this.jobs)) this.worker.postMessage(this.jobs, {})
	}

	stop() {
		this.worker.terminate()
	}
}

export class Pieces {
	// Without these the picture waits.
	readonly needed = new Queue()
	// A little beyond the picture, for the next turn or step.
	readonly ahead = new Queue()
	// All around him, baked but without a buffer. What is seen or ahead always wins the workers.
	readonly rear = new Queue()
	private readonly all = Array.makeBy(RINGS + FIELDS * FIELDS, key => new Piece(key))
	private readonly live = Array.empty<Piece>()
	private readonly spare = Array.empty<Tile>()
	private readonly lanes: readonly Lane[]
	private readonly device: GPUDevice
	private readonly layout: GPUBindGroupLayout
	private readonly meter: Meter
	private survey = 0
	private guard = 0
	private jumped = false

	constructor(options: {
		readonly device: GPUDevice
		readonly failed: () => void
		readonly layout: GPUBindGroupLayout
		readonly meter: Meter
		readonly seed: Seed
	}) {
		this.device = options.device
		this.layout = options.layout
		this.meter = options.meter
		this.lanes = Array.makeBy(
			pipe(navigator.hardwareConcurrency, Number.decrement, Number.clamp({maximum: 4, minimum: 1})),
			() => new Lane(this, options.seed, options.failed)
		)
	}

	begin(options: {readonly jumped: boolean}) {
		this.survey += 1
		this.jumped = options.jumped
		this.needed.clear()
		this.ahead.clear()
	}

	// From here on only what is asked for `rear` stays in reserve.
	turnsAround() {
		this.guard += 1
		this.rear.clear()
	}

	private place(x: number, z: number, step: number) {
		const across = step === 0 ? FIELDS : 20
		const period = step === 0 ? 1 : step * CELLS
		const first = step === 0 ? RINGS : (2 - Math.log2(step)) * 400
		const i = (((x / period) % across) + across) % across
		const j = (((z / period) % across) + across) % across
		const key = first + i + across * j
		const piece = this.all[key] ?? new Piece(key)
		if (piece.seen === 0 && piece.held === 0) this.live[this.live.length] = piece
		if (!piece.is(x, z, step)) {
			this.retire(piece)
			piece.becomes(x, z, step)
		}
		return piece
	}

	ask(x: number, z: number, step: number, queue: Queue) {
		const piece = this.place(x, z, step)
		if (queue === this.rear) {
			if (piece.held !== this.guard && Option.isNone(piece.baked)) queue.add(piece)
			piece.held = this.guard
			return piece
		}
		piece.seen = this.survey
		if (queue === this.needed) piece.drawn = this.survey
		if (Option.isNone(piece.baked)) queue.add(piece)
		else if (queue === this.needed && Option.isNone(piece.tile)) piece.tile = this.upload(piece.baked.value)
		return piece
	}

	// What a worker sends back, unless the piece has become another meanwhile.
	keep(job: PlotRequest, baked: Baked) {
		const piece = this.all[job.key]
		if (Predicate.isUndefined(piece) || Option.getOrUndefined(piece.busy) !== job) return
		piece.busy = Option.none()
		if (piece.seen !== this.survey && piece.held !== this.guard) return
		piece.baked = Option.some(baked)
		if (Predicate.hasProperty(baked, 'props')) return
		this.meter.add(Count.TilesGenerated, 1)
		if (piece.drawn === this.survey) piece.tile = this.upload(baked)
	}

	// What is needed first. Whoever gets it still has to ask it whether anything is missing.
	next() {
		return this.needed.take() ?? this.ahead.take() ?? this.rear.take()
	}

	private upload(mesh: Baked) {
		return Predicate.hasProperty(mesh, 'props') ? Option.none<Tile>() : Option.some(this.lay(mesh))
	}

	// Into a buffer another piece gave back, if there is one.
	private lay(mesh: Mesh) {
		const spare = this.spare[Number.decrement(this.spare.length)]
		if (Predicate.isNotUndefined(spare)) {
			this.spare.length = Number.decrement(this.spare.length)
			this.meter.add(Count.TilesReused, 1)
		}
		const room = spare ?? this.room()
		const bytes = VERTICES + 2 * (mesh.waterCount + (mesh.waterCount % 2))
		this.device.queue.writeBuffer(room.buffer, 0, mesh.bytes, 0, bytes)
		return {
			buffer: room.buffer,
			corners: 0,
			count: 0,
			crowns: mesh.crowns,
			distance: 0,
			first: 0,
			foam: mesh.foam,
			plots: room.plots,
			roots: mesh.roots,
			waterCount: mesh.waterCount
		} satisfies Tile
	}

	private room() {
		const buffer = this.device.createBuffer({
			label: Held.Terrain,
			size: TILE_BYTES,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX + GPUBufferUsage.STORAGE
		})
		return {
			buffer,
			plots: this.device.createBindGroup({
				entries: [{binding: 0, resource: {buffer, size: VERTICES}}],
				layout: this.layout
			})
		}
	}

	private retire(piece: Piece) {
		const tile = Option.getOrUndefined(piece.tile)
		if (Predicate.isUndefined(tile)) return false
		this.spare[this.spare.length] = tile
		return true
	}

	// Whether it is out of reach for good.
	private leaves(at: number) {
		const piece = this.live[at]
		if (Predicate.isUndefined(piece) || piece.seen === this.survey) return false
		if (!this.jumped && this.survey - piece.seen <= GRACE) return false
		if (this.retire(piece)) this.meter.add(Count.TilesEvicted, 1)
		piece.tile = Option.none()
		if (piece.held === this.guard) return false
		piece.clear()
		return true
	}

	// The survey is over: buffers out of reach are free for the next piece, and the workers go on.
	settle() {
		const kept = {count: 0, tiles: 0}
		forRange(0, this.live.length, index => {
			if (this.leaves(index)) return
			if (Option.isSome(Option.flatMap(Option.fromUndefinedOr(this.live[index]), one => one.tile))) kept.tiles += 1
			if (kept.count !== index) this.live.copyWithin(kept.count, index, Number.increment(index))
			kept.count += 1
		})
		this.live.length = kept.count
		const keep = Number.min(this.spare.length, this.needed.length + 8)
		for (const tile of Array.drop(this.spare, keep)) tile.buffer.destroy()
		this.spare.length = keep
		this.meter.keeps({live: kept.tiles, spare: keep})
		for (const lane of this.lanes) lane.send()
	}

	stop() {
		for (const lane of this.lanes) lane.stop()
	}
}

// Which pieces of the land are here. Workers bake them; only what this picture draws is given a buffer.
import {Array, Iterable, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import {groupOf} from './bindings.ts'
import {bufferOf} from './buffers.ts'
import {Count, Held} from './meter.ts'
import type {Meter} from './meter.ts'
import type {Seed, TerrainWork} from './terrain-worker.ts'
import {VERTICES} from './terrain.ts'
import type {Baked, PlotRequest} from './terrain.ts'

import {hire} from '#stretch/workers.ts'
import type {Hired} from '#stretch/workers.ts'

export type Mesh = Extract<Baked, {readonly bytes: ArrayBuffer}>
export type Tile = {
	readonly buffer: GPUBuffer
	// Of each blade: fewer the farther the tile.
	corners: number
	// Roots of grass that can be seen from here.
	count: number
	distance: number
	readonly mesh: Mesh
	readonly plots: GPUBindGroup
}

// Pictures one worker may take for what it was given: ten seconds of play, or twenty at sixty a second.
const JOB = 1200

class Piece {
	readonly job: PlotRequest
	baked = Option.none<Baked>()
	// A worker has it.
	busy = false
	tile = Option.none<Tile>()
	// The last picture that draws it, and the last reserve it belongs to.
	drawn = 0
	held = 0

	constructor(job: PlotRequest) {
		this.job = job
	}

	gets(baked: Option.Option<Baked>) {
		this.baked = baked
	}
}

// One worker and what it bakes just now.
class Lane {
	jobs: readonly Piece[] = []
	// The picture that gave them.
	private since = 0
	readonly worker: Hired<TerrainWork>

	constructor(seed: Seed, options: {readonly failed: () => void; readonly idle: (lane: Lane) => void}) {
		// Never another worker against a missing module: the page recovers as it does from lost graphics.
		this.worker = hire<TerrainWork>(new Worker(new URL('terrain-worker.ts', import.meta.url), {type: 'module'}), {
			answers: tiles => {
				Array.forEach(this.jobs, (piece, i) => {
					piece.gets(Array.get(tiles, i))
				})
				this.jobs = []
				options.idle(this)
			},
			fails: options.failed
		})
		this.worker.send(seed, [])
	}

	// A browser may end a worker without a word.
	isGone(picture: number) {
		return Array.isReadonlyArrayNonEmpty(this.jobs) && picture - this.since > JOB
	}

	take(jobs: readonly Piece[], picture: number) {
		this.jobs = jobs
		this.since = picture
		for (const piece of jobs) piece.busy = true
		this.worker.send(Array.map(jobs, Struct.get('job')), [])
	}
}

export class Pieces {
	// The picture waits for these. A piece can also be held in reserve, baked but without a buffer.
	private readonly needed = Array.empty<Piece>()
	// The first stride belongs to the landing, not to the first input after it.
	private readonly stride = Array.empty<Piece>()
	private readonly rear = Array.empty<Piece>()
	private readonly all = MutableHashMap.empty<number, Piece>()
	private readonly lanes: readonly Lane[]
	private readonly device: GPUDevice
	private readonly failed: () => void
	private readonly layout: GPUBindGroupLayout
	private readonly meter: Meter
	private picture = 0
	private reserve = 0

	constructor(options: {
		readonly device: GPUDevice
		readonly failed: () => void
		readonly layout: GPUBindGroupLayout
		readonly meter: Meter
		readonly seed: Seed
	}) {
		this.device = options.device
		this.failed = options.failed
		this.layout = options.layout
		this.meter = options.meter
		this.lanes = Array.makeBy(
			pipe(navigator.hardwareConcurrency, Number.decrement, Number.clamp({maximum: 4, minimum: 1})),
			() =>
				new Lane(options.seed, {
					failed: options.failed,
					idle: lane => {
						this.feed(lane)
					}
				})
		)
	}

	// What is needed first. Nine full tiles stay below 512 KiB of vertices and indices.
	private feed(lane: Lane) {
		if (Array.isReadonlyArrayNonEmpty(lane.jobs)) return
		if (Array.isArrayEmpty(this.needed) && Array.isArrayEmpty(this.stride) && Array.isArrayEmpty(this.rear)) return
		const jobs = pipe(
			Iterable.appendAll(this.stride, this.rear),
			Iterable.filter(piece => piece.drawn !== this.picture),
			ahead => Iterable.appendAll(this.needed, ahead),
			Iterable.filter(piece => !piece.busy && Option.isNone(piece.baked)),
			Iterable.take(9),
			Array.fromIterable
		)
		// Every remaining reserve piece is either here or in flight.
		if (jobs.length < 9) this.rear.length = 0
		if (Array.isArrayEmpty(jobs)) return
		lane.take(jobs, this.picture)
		this.meter.add(
			Count.TilesGenerated,
			Array.countBy(jobs, piece => piece.job.step > 0)
		)
	}

	begin() {
		this.picture += 1
		this.needed.length = 0
	}

	// From here on only what is held again stays in reserve.
	turnsAround() {
		this.reserve += 1
		this.stride.length = 0
		this.rear.length = 0
	}

	// Whether anything this picture draws is still missing.
	get waits() {
		if (Array.isArrayNonEmpty(this.needed) || Array.some(this.stride, piece => Option.isNone(piece.baked))) return true
		this.stride.length = 0
		return false
	}

	private piece(x: number, z: number, step: number) {
		const key = ((x + 2 ** 20) * 2 ** 21 + z + 2 ** 20) * 8 + step
		const kept = Option.getOrUndefined(MutableHashMap.get(this.all, key))
		if (Predicate.isNotUndefined(kept)) return kept
		const piece = new Piece({step, x, z})
		MutableHashMap.set(this.all, key, piece)
		return piece
	}

	// For this picture. Its props come with it, its tile with a buffer.
	need(x: number, z: number, step: number) {
		const piece = this.piece(x, z, step)
		if (piece.drawn === this.picture) return piece
		const baked = Option.getOrUndefined(piece.baked)
		piece.drawn = this.picture
		if (Predicate.isUndefined(baked)) {
			this.needed[this.needed.length] = piece
		} else if (Option.isNone(piece.tile) && Predicate.hasProperty(baked, 'bytes')) {
			piece.tile = Option.some(this.lay(baked))
		}
		return piece
	}

	// For the next turn or step.
	hold(x: number, z: number, step: number, options: {readonly landing: boolean}) {
		const piece = this.piece(x, z, step)
		const queue = options.landing ? this.stride : this.rear
		if (piece.held !== this.reserve && Option.isNone(piece.baked)) queue[queue.length] = piece
		piece.held = this.reserve
	}

	private lay(mesh: Mesh) {
		const buffer = bufferOf(
			this.device,
			Held.Terrain,
			GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX + GPUBufferUsage.STORAGE,
			new Uint8Array(mesh.bytes)
		)
		return {
			buffer,
			corners: 0,
			count: 0,
			distance: 0,
			mesh,
			plots: groupOf(this.device, this.layout, [{buffer, size: VERTICES}])
		} satisfies Tile
	}

	// What is out of sight for a while gives its buffer back, what is out of reach goes, and the workers go on.
	settle() {
		if (this.picture % 12 === 0) this.evict()
		if (Array.some(this.lanes, lane => lane.isGone(this.picture))) this.failed()
		this.dispatch()
	}

	// An explicit journey takes priority over an idle turn at the point of departure.
	cross(book: () => void) {
		const old = Array.copy(this.rear)
		this.rear.length = 0
		book()
		for (const piece of old) this.rear[this.rear.length] = piece
		this.dispatch()
	}

	private dispatch() {
		for (const lane of this.lanes) this.feed(lane)
	}
	private evict() {
		for (const entry of this.all) {
			const piece: Piece = entry[1]
			const tile = Option.getOrUndefined(piece.tile)
			const late = this.picture - piece.drawn > 12
			if (late && Predicate.isNotUndefined(tile)) {
				tile.buffer.destroy()
				piece.tile = Option.none()
				this.meter.add(Count.TilesEvicted, 1)
			}
			if (late && piece.held !== this.reserve) MutableHashMap.remove(this.all, entry[0])
		}
	}

	stop() {
		for (const lane of this.lanes) lane.worker.terminate()
	}
}

// Which props a picture draws. The graphics chip sorts every stamp into near, far or hidden and writes the draws itself:
// no list on the page, and nothing read back.
import {Array, Effect, Function, Number, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {STAMP} from './bounds.ts'
import type {Engine} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {Count, Held} from './meter.ts'
import type {Passes} from './passes.ts'
import {PARTS} from './props.ts'
import {Pyramid} from './pyramid.ts'
import reduction from './pyramid.wgsl?raw'
import {TRAVEL_PAD, TURN_PAD} from './receivers.ts'
import {Shader} from './shader.ts'
import visibility from './visibility.wgsl?raw'
import {numbers} from './words.ts'

import {forRange, larger, smaller} from '#rules/math.ts'
import {KIND} from '#rules/structures.ts'

// Bytes of one stamp as it is drawn.
const INSTANCE = 48
// Draws of one part, five words each: near and far, the leaves of both, and the two bands that only lay down depth.
const DRAW = {far: 1, farLeaf: 3, leaf: 2, mesh: 0, seed: 4} as const
// Stamps one group of the chip sorts.
const GROUP = 64
// Don't split the five-target paint pass for a sparse, geometry-light view.
const DENSE = 6_000_000
// What the shader does, by its number there.
const PHASE = {dense: 1, late: 2, light: 3, sparse: 0, wholeLight: 4} as const
// Which of its meshes, and whether the far ones are drawn apart: the sun sees all of them near.
const MODES = {
	leaf: {far: 'farLeaf', near: 'leaf', split: true},
	shadeLeaf: {far: 'farLeaf', near: 'leaf', split: false},
	shadow: {far: 'far', near: 'mesh', split: false},
	solid: {far: 'far', near: 'mesh', split: true}
} as const
export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(Record.keys(MODES))

// The draws of one pass and their stamps, both written by the chip.
type Drawn = {readonly args: GPUBuffer; stamps: GPUBuffer}
export type Cluster = {readonly lit: number; readonly near: number; readonly words: Float32Array}

export const buildCulling = Effect.fn('World.buildCulling')(function* (device: GPUDevice) {
	const depth = device.createShaderModule({code: reduction, label: 'Opaque depth'})
	function program(compute: GPUProgrammableStage) {
		return Effect.promise(() => device.createComputePipelineAsync({compute, layout: 'auto'}))
	}
	return yield* Effect.all(
		{
			compact: program({
				...new Shader(device, 'Prop visibility', numbers(KIND) + visibility).stage('compact'),
				constants: {pad: TURN_PAD, travel: TRAVEL_PAD}
			}),
			first: program({entryPoint: 'first', module: depth}),
			reduce: program({entryPoint: 'reduce', module: depth})
		},
		{concurrency: 'unbounded'}
	)
})
export type Culling = Effect.Success<ReturnType<typeof buildCulling>>

// Of one part, in the order of `DRAW`. Every first instance stays zero, as WebGPU asks everywhere: the bound slice of
// stamps picks the run. The leaves share the stamps of their wood; the ribbons of a hoop take their place.
function drawsOf(part: Part, options: {readonly ribbons: boolean}) {
	const near = [part.mesh.count, 0, 0]
	return [
		near,
		part.mesh.far > 0 ? [part.mesh.far, 0, part.mesh.count] : [part.far.count, 0, 0],
		// Two frayed ties, 28 by 5 squares each.
		[options.ribbons ? 28 * 5 * 6 * 2 : part.leaf.count, 0, 0],
		part.leaf.far > 0 ? [part.leaf.far, 0, part.leaf.count] : [part.leaf.count, 0, 0],
		near,
		near
	]
}

type Part = {
	// The first of its stamps; behind `count` near ones lie as many far, and those of both seeds.
	base: number
	readonly bucket: {readonly chunks: Cluster[]; count: number}
	readonly casts: boolean
	readonly command: number
	readonly far: ReturnType<GroveKit['get']>
	readonly farLeaf: ReturnType<GroveKit['get']>
	readonly kind: number
	readonly leaf: ReturnType<GroveKit['get']>
	readonly mesh: ReturnType<GroveKit['get']>
	readonly name: string
	readonly split: boolean
}

function submit(
	pass: GPURenderPassEncoder,
	list: Drawn,
	part: Part,
	options: {readonly draw: number; readonly run: number}
) {
	pass.setVertexBuffer(1, list.stamps, (part.base + options.run * part.bucket.count) * INSTANCE)
	pass.drawIndexedIndirect(list.args, (part.command + options.draw) * 20)
}

export class Props {
	readonly bed: number
	// Too much stands here to draw it blind: first what the last picture suggests, then what it wrongly left out.
	dense = false
	private readonly device: GPUDevice
	private readonly engine: Engine
	private readonly compact: GPUComputePipeline
	private readonly pyramid: Pyramid
	private readonly parts: readonly Part[]
	private readonly hoop: Option.Option<Part>
	private readonly template: GPUBuffer
	private readonly phases: readonly GPUBuffer[]
	private readonly early: Drawn
	private readonly late: Drawn
	private clusters: GPUBuffer
	private pending: GPUBuffer
	private source: GPUBuffer
	// Where the stamps of a baked field lie. Fields are added behind each other; once full, all start over together.
	private spans = new WeakMap<Float32Array, number>()
	private end = 0
	private groups = 0
	private total = 0

	constructor(engine: Engine, grove: GroveKit, culling: Culling) {
		const device: GPUDevice = engine.device
		this.parts = Array.map(PARTS, (part, i) => {
			const bucket = {chunks: Array.empty<Cluster>(), count: 0}
			const mesh = grove.get(part.name)
			const leaf = grove.get(part.leaf)
			const far = String.isEmpty(part.far) ? mesh : grove.get(part.far)
			const split = mesh !== far || mesh.far > 0 || leaf.far > 0
			return {...part, base: 0, bucket, command: i * 6, far, farLeaf: leaf, leaf, mesh, split} satisfies Part
		})
		this.device = device
		this.engine = engine
		this.compact = culling.compact
		this.pyramid = new Pyramid(device, culling)
		this.bed = pipe(
			this.parts,
			Array.findFirstIndex(part => part.name === 'bed'),
			Option.getOrElse(Function.constant(-1))
		)
		this.hoop = Array.findFirst(this.parts, part => part.name === 'ring')
		const commands = Uint32Array.from(
			Array.flatMap(this.parts, part =>
				Array.flatMap(drawsOf(part, {ribbons: part.name === 'ring'}), draw => [...draw, 0, 0])
			)
		)
		this.template = this.buffer(commands.byteLength, GPUBufferUsage.COPY_SRC)
		device.queue.writeBuffer(this.template, 0, commands)
		this.phases = Array.makeBy(5, i => {
			const phase = this.buffer(16, GPUBufferUsage.UNIFORM)
			device.queue.writeBuffer(phase, 0, Uint32Array.of(i))
			return phase
		})
		this.early = this.drawn()
		this.late = this.drawn()
		this.clusters = this.buffer(32)
		this.pending = this.buffer(4)
		this.source = this.buffer(STAMP * 4)
	}

	private buffer(size: number, usage: number = GPUBufferUsage.STORAGE) {
		return this.device.createBuffer({label: Held.Prop, size, usage: usage + GPUBufferUsage.COPY_DST})
	}

	private drawn() {
		return {
			args: this.buffer(this.template.size, GPUBufferUsage.STORAGE + GPUBufferUsage.INDIRECT),
			stamps: this.buffer(INSTANCE, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)
		} satisfies Drawn
	}

	private grown(old: GPUBuffer, bytes: number) {
		if (old.size >= bytes) return old
		old.destroy()
		return this.device.createBuffer({label: Held.Prop, size: 2 ** Math.ceil(Math.log2(bytes)), usage: old.usage})
	}

	add(index: number, chunk: Cluster) {
		const bucket = this.parts[index]?.bucket
		if (Predicate.isNotUndefined(bucket)) bucket.chunks[bucket.chunks.length] = chunk
	}

	// All that was added since the last time stands there now, and nothing else.
	update() {
		const size = this.measure()
		this.groups = size.groups
		this.total = size.count
		this.dense = size.corners > DENSE
		if ((this.end + size.fresh) * STAMP * 4 > this.source.size) {
			this.spans = new WeakMap()
			this.end = 0
			this.source = this.grown(this.source, larger(4096, 2 * size.count) * STAMP * 4)
			this.pending = this.grown(this.pending, this.source.size / STAMP)
		}
		const runs = this.runs()
		this.clusters = this.grown(this.clusters, runs.byteLength)
		this.device.queue.writeBuffer(this.clusters, 0, runs)
		const bytes = size.count * 4 * INSTANCE
		this.early.stamps = this.grown(this.early.stamps, bytes)
		if (this.dense) this.late.stamps = this.grown(this.late.stamps, bytes)
	}

	private measure() {
		const size = {corners: 0, count: 0, fresh: 0, groups: 0}
		for (const part of this.parts) {
			const counts = Array.map(part.bucket.chunks, chunk => chunk.words.length / STAMP)
			const count = Number.sumAll(counts)
			part.bucket.count = count
			part.base = size.count * 4
			size.count += count
			size.corners += count * part.mesh.count
			size.groups += Number.sumAll(Array.map(counts, one => Math.ceil(one / GROUP)))
			size.fresh += Number.sumAll(
				Array.map(part.bucket.chunks, chunk => (this.spans.has(chunk.words) ? 0 : chunk.words.length / STAMP))
			)
		}
		return size
	}

	private resident(words: Float32Array) {
		const kept = this.spans.get(words)
		if (Predicate.isNotUndefined(kept)) return kept
		const start = this.end
		this.device.queue.writeBuffer(this.source, start * STAMP * 4, words)
		this.spans.set(words, start)
		this.end += words.length / STAMP
		return start
	}

	private runs() {
		const runs = new Uint32Array(this.groups * 8)
		const cursor = {at: 0}
		for (const part of this.parts) {
			for (const chunk of part.bucket.chunks) {
				const count = chunk.words.length / STAMP
				const start = this.resident(chunk.words)
				const rest = [part.command, chunk.lit, part.base, part.bucket.count, chunk.near, part.split ? 1 : 0]
				forRange(0, Math.ceil(count / GROUP), i => {
					runs.set([start + i * GROUP, smaller(GROUP, count - i * GROUP), ...rest], cursor.at)
					cursor.at += 8
				})
			}
			part.bucket.chunks.length = 0
		}
		return runs
	}

	private sift(pass: GPUComputePassEncoder, list: Drawn, phase: number) {
		const mode = this.phases[phase]
		if (Predicate.isUndefined(mode) || this.groups === 0) return
		const buffers = [this.engine.frameBuffer, this.source, this.clusters, list.args, list.stamps, this.pending]
		const blank = phase !== PHASE.dense && phase !== PHASE.late
		pass.setPipeline(this.compact)
		pass.setBindGroup(
			0,
			this.device.createBindGroup({
				entries: [
					...Array.map(buffers, (buffer, binding) => ({binding, resource: {buffer}})),
					{binding: 6, resource: this.pyramid.view({blank})},
					{binding: 7, resource: {buffer: mode}}
				],
				layout: this.compact.getBindGroupLayout(0)
			})
		)
		pass.dispatchWorkgroups(this.groups)
	}

	private empty(passes: Passes, list: Drawn) {
		passes.encoder.copyBufferToBuffer(this.template, 0, list.args, 0, this.template.size)
	}

	// What throws a shadow into the picture, or into the whole map where that is no more work.
	light(passes: Passes, options: {readonly cove: boolean}) {
		const whole = !this.dense || options.cove
		this.empty(passes, this.early)
		passes.compute('light', pass => {
			this.sift(pass, this.early, whole ? PHASE.wholeLight : PHASE.light)
		})
		return {whole}
	}

	cull(passes: Passes, depth: GPUTexture) {
		this.engine.meter.add(Count.PropCandidates, this.total)
		if (this.dense) this.pyramid.fit(depth)
		this.empty(passes, this.early)
		passes.compute('cull', pass => {
			this.sift(pass, this.early, this.dense ? PHASE.dense : PHASE.sparse)
		})
	}

	// Once the first solids stand: what the last picture hid and this one does not.
	recall(passes: Passes) {
		this.empty(passes, this.late)
		passes.compute('pyramid', pass => {
			this.pyramid.build(pass)
			this.sift(pass, this.late, PHASE.late)
		})
	}

	// Only the two projected-coverage bands have a second draw. Submit
	// the foreground band across materials before any middle-distance wall.
	seed(pass: GPURenderPassEncoder) {
		for (const band of [0, 1]) {
			for (const part of this.parts) {
				if (part.kind > 0 && part.bucket.count > 0) {
					part.mesh.bind(pass)
					submit(pass, this.early, part, {draw: DRAW.seed + band, run: 2 + band})
				}
			}
		}
	}

	draw(pass: GPURenderPassEncoder, mode: Mode) {
		this.list(pass, this.early, mode)
	}

	recalled(pass: GPURenderPassEncoder, mode: Mode) {
		if (this.dense) this.list(pass, this.late, mode)
	}

	private list(pass: GPURenderPassEncoder, list: Drawn, mode: Mode) {
		const shows = MODES[mode]
		for (const part of this.parts) {
			const mesh = part[shows.near]
			if (part.bucket.count > 0 && mesh.count > 0 && (part.casts || shows.split)) {
				mesh.bind(pass)
				submit(pass, list, part, {draw: DRAW[shows.near], run: 0})
				if (shows.split && part.split) {
					part[shows.far].bind(pass)
					submit(pass, list, part, {draw: DRAW[shows.far], run: 1})
				}
			}
		}
	}

	ribbons(pass: GPURenderPassEncoder) {
		const hoop = Option.getOrUndefined(this.hoop)
		if (Predicate.isUndefined(hoop) || hoop.bucket.count === 0) return
		for (const list of this.dense ? [this.early, this.late] : [this.early]) {
			pass.setVertexBuffer(0, list.stamps, hoop.base * INSTANCE)
			pass.drawIndirect(list.args, (hoop.command + DRAW.leaf) * 20)
		}
	}
}

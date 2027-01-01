// Which props a picture draws. The graphics chip sorts every stamp into near, far or hidden and writes the draws itself:
// no list on the page, and nothing read back.
import {
	Array,
	Effect,
	Function,
	HashMap,
	MutableHashMap,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {groupOf} from './bindings.ts'
import blocks from './blocks.wgsl?raw'
import {STAMP} from './bounds.ts'
import {bufferOf} from './buffers.ts'
import type {Engine} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {Count, Held} from './meter.ts'
import type {Passes} from './passes.ts'
import {PARTS, wardMesh} from './props.ts'
import {Pyramid} from './pyramid.ts'
import reduction from './pyramid.wgsl?raw'
import {Shader} from './shader.ts'
import visibility from './visibility.wgsl?raw'
import {numbers} from './words.ts'

import {f32, forRange, larger, smaller} from '#rules/math.ts'
import {locationOf} from '#rules/stock.ts'
import {KIND} from '#rules/structures.ts'
import type {Scar, Wreckage} from '#rules/wreckage.ts'

// Bytes of one stamp as it is drawn.
const INSTANCE = 48
// Draws of one part, five words each: near and far, the leaves of both, and the two bands that only lay down depth.
const DRAW = {far: 1, farLeaf: 3, leaf: 2, mesh: 0, seed: 4} as const
// Stamps one group of the chip sorts.
const GROUP = 64
// What the shader does, by its number there.
const PHASE = {early: 0, late: 1, light: 2} as const
// Which of its meshes, and whether the far ones are drawn apart: the sun sees all of them near.
const MODES = {
	leaf: {far: 'farLeaf', near: 'leaf', split: true},
	shadeLeaf: {far: 'farLeaf', near: 'leaf', split: false},
	shadow: {far: 'far', near: 'mesh', split: false},
	solid: {far: 'far', near: 'mesh', split: true}
} as const
const HIDDEN = Float32Array.of(1)
const SHOWN = Float32Array.of(0)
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
			compact: program(
				new Shader(device, 'Prop visibility', Array.join([numbers(KIND), blocks, visibility], '\n')).stage('compact')
			),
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
	readonly wood: boolean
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

// Near it, and far from it where that has a mesh of its own.
function both(pass: GPURenderPassEncoder, list: Drawn, part: Part, mode: Mode) {
	const shows = MODES[mode]
	const mesh = part[shows.near]
	if (part.bucket.count === 0 || mesh.count === 0 || !(part.casts || shows.split)) return
	mesh.bind(pass)
	submit(pass, list, part, {draw: DRAW[shows.near], run: 0})
	if (!shows.split || !part.split) return
	part[shows.far].bind(pass)
	submit(pass, list, part, {draw: DRAW[shows.far], run: 1})
}

export class Props {
	readonly bed: number
	private readonly device: GPUDevice
	private readonly engine: Engine
	private readonly compact: GPUComputePipeline
	readonly pyramid: Pyramid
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
	private readonly positions = MutableHashMap.empty<string, number>()
	private masked = MutableHashMap.empty<string, number>()
	private known: unknown
	shadowsChanged = false

	// Touch only the spare word of a resident bounding box, never the baked field.
	// Also undo speculative cuts when the input journal corrects them.
	damage(world: Option.Option<Wreckage>) {
		const fields = Option.getOrUndefined(world)?.fields
		if (fields === this.known) return
		this.known = fields
		const hidden = MutableHashMap.empty<string, number>()
		if (Predicate.isNotUndefined(fields)) {
			for (const list of HashMap.values(fields)) {
				Array.forEach(list, scar => this.hide(hidden, scar))
			}
		}
		for (const entry of this.masked) if (!MutableHashMap.has(hidden, entry[0])) this.mask(entry[1], SHOWN)
		this.masked = hidden
	}
	private hide(hidden: MutableHashMap.MutableHashMap<string, number>, scar: Scar) {
		if (scar.length === -2) return
		const offset = Option.getOrUndefined(MutableHashMap.get(this.positions, scar.key))
		if (Predicate.isUndefined(offset)) return
		MutableHashMap.set(hidden, scar.key, offset)
		if (Option.getOrUndefined(MutableHashMap.get(this.masked, scar.key)) !== offset) this.mask(offset, HIDDEN)
	}
	private mask(offset: number, words: Float32Array<ArrayBuffer>) {
		this.device.queue.writeBuffer(this.source, offset, words)
		this.shadowsChanged = true
	}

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
			return {
				...part,
				base: 0,
				bucket,
				command: i * 6,
				far,
				farLeaf: leaf,
				leaf,
				mesh,
				split,
				wood: part.sort === 'tree' || part.name === wardMesh('bent_pine_wood')
			} satisfies Part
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
		this.template = this.buffer(commands, GPUBufferUsage.COPY_SRC)
		this.phases = Array.makeBy(3, i => this.buffer(Uint32Array.of(i, 0, 0, 0), GPUBufferUsage.UNIFORM))
		this.early = this.drawn()
		this.late = this.drawn()
		this.clusters = this.buffer(32)
		this.pending = this.buffer(4)
		this.source = this.buffer(STAMP * 4)
	}

	private buffer(from: Uint32Array | number, usage: number = GPUBufferUsage.STORAGE) {
		return bufferOf(this.device, Held.Prop, usage, from)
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
		if ((this.end + size.fresh) * STAMP * 4 > this.source.size) {
			MutableHashMap.clear(this.positions)
			MutableHashMap.clear(this.masked)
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
		this.late.stamps = this.grown(this.late.stamps, bytes)
	}

	private measure() {
		const size = {count: 0, fresh: 0, groups: 0}
		for (const part of this.parts) {
			const counts = Array.map(part.bucket.chunks, chunk => chunk.words.length / STAMP)
			const count = Number.sumAll(counts)
			part.bucket.count = count
			part.base = size.count * 4
			size.count += count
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
		this.known = undefined
		forRange(0, words.length / STAMP, n => {
			const at = n * STAMP
			const kind = f32(words, at + 3)
			if (kind === KIND.built || Number.between(kind, {maximum: KIND.birch, minimum: KIND.oak})) {
				const key = locationOf(f32(words, at), f32(words, Number.increment(at)), f32(words, at + 2))
				MutableHashMap.set(this.positions, key, ((start + n) * STAMP + 15) * 4)
			}
		})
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
		const layout = this.compact.getBindGroupLayout(0)
		pass.setPipeline(this.compact)
		pass.setBindGroup(
			0,
			groupOf(this.device, layout, [
				this.engine.frameBuffer,
				this.source,
				this.clusters,
				list.args,
				list.stamps,
				this.pending,
				this.pyramid.texture,
				mode
			])
		)
		pass.dispatchWorkgroups(this.groups)
	}

	private empty(passes: Passes, list: Drawn) {
		passes.encoder.copyBufferToBuffer(this.template, 0, list.args, 0, this.template.size)
	}

	// What throws a shadow into the sun's map.
	light(passes: Passes) {
		this.shadowsChanged = false
		this.empty(passes, this.early)
		passes.compute('light', pass => {
			this.sift(pass, this.early, PHASE.light)
		})
	}

	// First what the last picture suggests, then in `recall` what it wrongly left out.
	cull(passes: Passes) {
		this.engine.meter.add(Count.PropCandidates, this.total)
		this.empty(passes, this.early)
		passes.compute('cull', pass => {
			this.sift(pass, this.early, PHASE.early)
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
			for (const part of this.parts) this.front(pass, part, band)
		}
	}

	// The trees before the lens, which tear open there. What they hide is not painted afterwards.
	trees(pass: GPURenderPassEncoder, options: {readonly isLate: boolean}) {
		for (const part of this.parts) {
			if (part.wood && part.bucket.count > 0) {
				part.mesh.bind(pass)
				submit(pass, options.isLate ? this.late : this.early, part, {draw: DRAW.seed, run: 2})
			}
		}
	}

	private front(pass: GPURenderPassEncoder, part: Part, band: number) {
		if (part.kind === 0 || part.wood || part.bucket.count === 0) return
		part.mesh.bind(pass)
		submit(pass, this.early, part, {draw: DRAW.seed + band, run: 2 + band})
	}

	draw(pass: GPURenderPassEncoder, mode: Mode) {
		this.list(pass, this.early, mode)
	}

	recalled(pass: GPURenderPassEncoder, mode: Mode) {
		this.list(pass, this.late, mode)
	}

	private list(pass: GPURenderPassEncoder, list: Drawn, mode: Mode) {
		for (const part of this.parts) both(pass, list, part, mode)
	}

	ribbons(pass: GPURenderPassEncoder) {
		const hoop = Option.getOrUndefined(this.hoop)
		if (Predicate.isUndefined(hoop) || hoop.bucket.count === 0) return
		for (const list of [this.early, this.late]) {
			pass.setVertexBuffer(0, list.stamps, hoop.base * INSTANCE)
			pass.drawIndirect(list.args, (hoop.command + DRAW.leaf) * 20)
		}
	}
}

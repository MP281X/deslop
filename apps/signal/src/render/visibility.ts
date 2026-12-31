import {Array, Function, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {STAMP} from './bounds.ts'
import type {Engine} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {KIND_WGSL} from './kinds.ts'
import {Count, Held} from './meter.ts'
import {propBuckets} from './props.ts'
import reduction from './pyramid.wgsl?raw'
import {TRAVEL_PAD, TURN_PAD} from './receivers.ts'
import {Shader} from './shader.ts'
import visibility from './visibility.wgsl?raw'

import {forRange, larger, smaller} from '#rules/math.ts'

const INSTANCE = 48
const COMMAND = 20
const RUN = 6
const LEVELS = 6
const GROUP = 64
export type Cluster = {readonly lit: number; readonly near: number; readonly words: Float32Array}
export type Stamp = Pick<GPUComputePassDescriptor, 'timestampWrites'>

function hierarchy(device: GPUDevice, depth: GPUTexture) {
	const module = device.createShaderModule({code: reduction, label: 'Opaque depth'})
	const width = Math.ceil(depth.width / 128) * 32
	const height = Math.ceil(depth.height / 128) * 32
	const texture = device.createTexture({
		format: 'r32float',
		label: Held.Target,
		mipLevelCount: LEVELS,
		size: [width, height],
		usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
	})
	function program(entryPoint: string) {
		return device.createComputePipeline({compute: {entryPoint, module}, layout: 'auto'})
	}
	const first = program('first')
	const reduce = program('reduce')
	function mip(baseMipLevel: number) {
		return texture.createView({baseMipLevel, mipLevelCount: 1})
	}
	const steps = Array.makeBy(LEVELS, i => {
		const pipeline = i === 0 ? first : reduce
		return {
			group: device.createBindGroup({
				entries: [
					{binding: i === 0 ? 0 : 1, resource: i === 0 ? depth.createView() : mip(Number.decrement(i))},
					{binding: 2, resource: mip(i)}
				],
				layout: pipeline.getBindGroupLayout(0)
			}),
			pipeline,
			x: Math.ceil(width / 2 ** i / 8),
			y: Math.ceil(height / 2 ** i / 8)
		}
	})
	return {
		build(pass: GPUComputePassEncoder) {
			for (const step of steps) {
				pass.setPipeline(step.pipeline)
				pass.setBindGroup(0, step.group)
				pass.dispatchWorkgroups(step.x, step.y)
			}
		},
		depth,
		texture
	}
}

// Each immutable worker packet occupies one span. Append on first use;
// reclaim the entire inactive tail together rather than moving the visible
// city whenever one field changes. No CPU visibility list or GPU readback.
export function visibilityLists(engine: Engine, grove: GroveKit) {
	const device = engine.device
	function buffer(size: number, usage: number = GPUBufferUsage.STORAGE) {
		return device.createBuffer({label: Held.Prop, size, usage: usage + GPUBufferUsage.COPY_DST})
	}
	const kit = propBuckets(() => ({chunks: Array.empty<Cluster>(), count: 0}))
	const parts = Array.map(kit.all, (part, i) => {
		const mesh = grove.get(part.mesh)
		const leaf = grove.get(part.leaf)
		const far = String.isEmpty(part.far) ? mesh : grove.get(part.far)
		const split = mesh !== far || mesh.far > 0 || leaf.far > 0
		return {...part, base: 0, command: i * RUN, far, leaf, mesh, split}
	})
	const commands = new Uint32Array(parts.length * RUN * 5)
	const template = buffer(commands.byteLength, GPUBufferUsage.COPY_SRC)
	const modes = Array.makeBy(5, i => {
		const mode = buffer(16, GPUBufferUsage.UNIFORM)
		device.queue.writeBuffer(mode, 0, Uint32Array.of(i))
		return mode
	})
	const compact = device.createComputePipeline({
		compute: {
			...new Shader(device, 'Prop visibility', KIND_WGSL + visibility).stage('compact'),
			constants: {pad: TURN_PAD, travel: TRAVEL_PAD}
		},
		layout: 'auto'
	})
	const blank = device.createTexture({
		format: 'r32float',
		label: Held.Target,
		size: [1, 1],
		usage: GPUTextureUsage.TEXTURE_BINDING
	})
	const store = {clusters: buffer(32), pending: buffer(4), source: buffer(80)}
	const cache = {
		dense: false,
		depth: Option.none<ReturnType<typeof hierarchy>>(),
		end: 0,
		groups: 0,
		resident(words: Float32Array) {
			const existing = this.spans.get(words)
			if (Predicate.isNotUndefined(existing)) return existing
			const start: number = this.end
			device.queue.writeBuffer(store.source, start * STAMP * 4, words)
			this.spans.set(words, start)
			this.end += words.length / STAMP
			return start
		},
		spans: new WeakMap<Float32Array, number>(),
		total: 0
	}
	function output() {
		return {
			args: buffer(commands.byteLength, GPUBufferUsage.STORAGE + GPUBufferUsage.INDIRECT),
			stamps: buffer(INSTANCE, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)
		}
	}
	const early = output()
	const late = output()
	function resize(old: GPUBuffer, bytes: number) {
		if (old.size >= bytes) return old
		old.destroy()
		return device.createBuffer({label: Held.Prop, size: 2 ** Math.ceil(Math.log2(bytes)), usage: old.usage})
	}
	function encode(encoder: GPUCommandEncoder, phase: number, stamp: Stamp) {
		const list = phase === 2 ? late : early
		encoder.copyBufferToBuffer(template, 0, list.args, 0, template.size)
		const pass = encoder.beginComputePass(stamp)
		if (phase === 2) {
			Option.map(cache.depth, tree => {
				tree.build(pass)
			})
		}
		// A shadow pass can precede a resize that retires the old pyramid in this same encoder.
		const image = phase === 1 || phase === 2 ? (Option.getOrUndefined(cache.depth)?.texture ?? blank) : blank
		const mode = modes[phase]
		if (Predicate.isNotUndefined(mode) && cache.groups > 0) {
			pass.setPipeline(compact)
			pass.setBindGroup(
				0,
				device.createBindGroup({
					entries: [
						...Array.map(
							[engine.frameBuffer, store.source, store.clusters, list.args, list.stamps, store.pending],
							(item, binding) => ({binding, resource: {buffer: item}})
						),
						{binding: 6, resource: image.createView()},
						{binding: 7, resource: {buffer: mode}}
					],
					layout: compact.getBindGroupLayout(0)
				})
			)
			pass.dispatchWorkgroups(cache.groups)
		}
		pass.end()
	}
	function command(index: number, count: number, first = 0) {
		commands.set([count, 0, first, 0, 0], index * 5)
	}
	// All indirect firstInstance fields remain zero (portable WebGPU).
	// The bound vertex slice selects the run. The two leaf commands share
	// solid survivors; for rings the first leaf command draws the ribbons.
	for (const part of parts) {
		const index: number = part.command
		command(index, part.mesh.count)
		command(
			Number.increment(index),
			part.mesh.far > 0 ? part.mesh.far : part.far.count,
			part.mesh.far > 0 ? part.mesh.count : 0
		)
		command(index + 2, part.bucket === kit.buckets.ring ? 28 * 5 * 6 * 2 : part.leaf.count)
		command(index + 3, part.leaf.far > 0 ? part.leaf.far : part.leaf.count, part.leaf.far > 0 ? part.leaf.count : 0)
		command(index + 4, part.mesh.count)
		command(index + 5, part.mesh.count)
	}
	device.queue.writeBuffer(template, 0, commands)
	const Mode = Schema.Literals(['shadow', 'solid', 'leaf', 'shadeLeaf'])
	function draw(pass: GPURenderPassEncoder, list: typeof early, mode: typeof Mode.Type) {
		const shadow = mode === 'shadow' || mode === 'shadeLeaf'
		const leaf = mode === 'leaf' || mode === 'shadeLeaf'
		Array.forEach(parts, part => {
			const capacity: number = part.bucket.count
			if (capacity === 0 || (shadow && !part.casts) || (leaf && part.leaf.count === 0)) {
				return
			}
			const mesh = leaf ? part.leaf : part.mesh
			mesh.bind(pass)
			const index = part.command + (leaf ? 2 : 0)
			pass.setVertexBuffer(1, list.stamps, part.base * INSTANCE)
			pass.drawIndexedIndirect(list.args, index * COMMAND)
			if (!shadow && part.split) {
				if (!leaf && part.far !== mesh) part.far.bind(pass)
				pass.setVertexBuffer(1, list.stamps, (part.base + capacity) * INSTANCE)
				pass.drawIndexedIndirect(list.args, Number.increment(index) * COMMAND)
			}
		})
	}
	const bed = pipe(
		parts,
		Array.findFirstIndex(p => p.bucket === kit.buckets.bed),
		Option.getOrElse(Function.constant(-1))
	)
	return {
		add(index: number, chunk: Cluster) {
			const bucket = parts[index]?.bucket
			if (Predicate.isNotUndefined(bucket)) bucket.chunks[bucket.chunks.length] = chunk
		},
		bed,
		bedBox: grove.bounds[bed],
		begin(encoder: GPUCommandEncoder, depth: GPUTexture, stamp: Stamp) {
			engine.meter.add(Count.PropCandidates, cache.total)
			const current = Option.getOrUndefined(cache.depth)
			if (current?.depth !== depth) {
				current?.texture.destroy()
				cache.depth = Option.none()
			}
			if (cache.dense && Option.isNone(cache.depth)) cache.depth = Option.some(hierarchy(device, depth))
			encode(encoder, cache.dense ? 1 : 0, stamp)
			return cache.dense
		},
		destroy() {
			for (const item of [
				store.source,
				store.clusters,
				store.pending,
				early.args,
				late.args,
				early.stamps,
				late.stamps,
				template,
				blank,
				...modes
			]) {
				item.destroy()
			}
			Option.map(cache.depth, tree => {
				tree.texture.destroy()
			})
		},
		draw(pass: GPURenderPassEncoder, mode: Parameters<typeof draw>[2]) {
			draw(pass, early, mode)
			if (cache.dense && mode === 'leaf') draw(pass, late, mode)
		},
		finish(pass: GPURenderPassEncoder) {
			draw(pass, late, 'solid')
		},
		retest(encoder: GPUCommandEncoder, stamp: Stamp) {
			encode(encoder, 2, stamp)
		},
		ribbons(pass: GPURenderPassEncoder) {
			Array.forEach(parts, part => {
				if (part.bucket !== kit.buckets.ring || part.bucket.count === 0) return
				for (const list of cache.dense ? [early, late] : [early]) {
					pass.setVertexBuffer(0, list.stamps, part.base * INSTANCE)
					pass.drawIndirect(list.args, (part.command + 2) * COMMAND)
				}
			})
		},
		seed(pass: GPURenderPassEncoder) {
			// Only the two projected-coverage bands have a second draw. Submit
			// the foreground band across materials before any middle-distance wall.
			for (const band of [0, 1]) {
				for (const part of parts) {
					if (part.kind > 0 && part.bucket.count > 0) {
						part.mesh.bind(pass)
						pass.setVertexBuffer(1, early.stamps, (part.base + (2 + band) * part.bucket.count) * INSTANCE)
						pass.drawIndexedIndirect(early.args, (part.command + 4 + band) * COMMAND)
					}
				}
			}
		},
		shadow(encoder: GPUCommandEncoder, stamp: Stamp, close: {readonly cove: boolean}) {
			const whole = !cache.dense || close.cove
			encode(encoder, whole ? 4 : 3, stamp)
			return {whole}
		},
		update() {
			const sizes = {count: 0, extra: 0, groups: 0, vertices: 0}
			for (const part of parts) {
				part.bucket.count = 0
				for (const chunk of part.bucket.chunks) {
					const count = chunk.words.length / STAMP
					if (!cache.spans.has(chunk.words)) sizes.extra += count
					sizes.groups += Math.ceil(count / GROUP)
					part.bucket.count += count
				}
				const count: number = part.bucket.count
				part.base = sizes.count * 4
				sizes.count += count
				sizes.vertices += count * part.mesh.count
			}
			cache.groups = sizes.groups
			cache.total = sizes.count
			// Don't split the five-target paint pass for a sparse, geometry-light view.
			cache.dense = sizes.vertices > 6_000_000
			if ((cache.end + sizes.extra) * STAMP * 4 > store.source.size) {
				cache.spans = new WeakMap()
				cache.end = 0
				store.source = resize(store.source, larger(4096, 2 * sizes.count) * STAMP * 4)
				store.pending = resize(store.pending, store.source.size / STAMP)
			}
			const runs = new Uint32Array(cache.groups * 8)
			const cursor = {at: 0}
			for (const part of parts) {
				for (const chunk of part.bucket.chunks) {
					const words: Float32Array = chunk.words
					const count = words.length / STAMP
					const start = cache.resident(words)
					forRange(0, Math.ceil(count / GROUP), i => {
						const offset = i * GROUP
						runs.set(
							[
								start + offset,
								smaller(GROUP, count - offset),
								part.command,
								chunk.lit,
								part.base,
								part.bucket.count,
								chunk.near,
								part.split ? 1 : 0
							],
							cursor.at
						)
						cursor.at += 8
					})
				}
				part.bucket.chunks.length = 0
			}
			store.clusters = resize(store.clusters, runs.byteLength)
			device.queue.writeBuffer(store.clusters, 0, runs)

			const bytes = sizes.count * 4 * INSTANCE
			early.stamps = resize(early.stamps, bytes)
			if (cache.dense) late.stamps = resize(late.stamps, bytes)
		}
	}
}

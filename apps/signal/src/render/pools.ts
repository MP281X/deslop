// Fixed half-metre cells around the eye, rasterized on the GPU. Retile only on a new stretch or after crossing 16 m.
import {Effect, Function, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Shader} from './shader.ts'
import type {ResidentSlot} from './streams.ts'

import {f32, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDE = 256
const STEP = 16
const CELL = 0.5
const MAX_LAMPS = 256
const HALF = (SIDE * CELL) / 2

// Maps a wrapped texel coordinate (0..255) back to its world cell centre around [cx, cz].
export function poolWorldCoord(texel: number, centre: number) {
	const base = Math.floor((centre - HALF) / CELL)
	return (base + ((((texel - base) % SIDE) + SIDE) % SIDE) + 0.5) * CELL
}

export class Pools {
	readonly sheet: GPUTexture
	readonly byteLength = SIDE * SIDE * 8
	private readonly device: GPUDevice
	private readonly paramsBuf: GPUBuffer
	private readonly lampsBuf: GPUBuffer
	private readonly params = new Float32Array(4)
	private readonly lamps = new Float32Array(MAX_LAMPS * 4)
	private pipeline = Option.none<GPUComputePipeline>()
	private bind = Option.none<GPUBindGroup>()
	private x = Infinity
	private z = Infinity
	private revision = -1
	private hasLamps = false

	constructor(device: GPUDevice) {
		this.device = device
		this.sheet = device.createTexture({
			format: 'rgba16float',
			label: 'Lamp pools',
			size: [SIDE, SIDE],
			usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
		})
		this.paramsBuf = device.createBuffer({
			label: 'Lamp pool params',
			size: 16,
			usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
		})
		this.lampsBuf = device.createBuffer({
			label: 'Lamp pool list',
			size: MAX_LAMPS * 16,
			usage: GPUBufferUsage.STORAGE + GPUBufferUsage.COPY_DST
		})
	}

	readonly warm = Effect.suspend(() => {
		if (Option.isSome(this.pipeline)) return Effect.void
		const shader = new Shader(
			this.device,
			'Lamp pools',
			`
struct PoolParams {
	origin: vec4f,
}
@group(0) @binding(0) var<uniform> params: PoolParams;
@group(0) @binding(1) var<storage, read> lamps: array<vec4f>;
@group(0) @binding(2) var sheet: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn lampPools(@builtin(global_invocation_id) id: vec3u) {
	if (id.x >= 256u || id.y >= 256u) { return; }
	let baseU = i32(floor((params.origin.x - 64.0) * 2.0));
	let baseV = i32(floor((params.origin.y - 64.0) * 2.0));
	let u = baseU + ((i32(id.x) - baseU) & 255);
	let v = baseV + ((i32(id.y) - baseV) & 255);
	let wx = (f32(u) + 0.5) * 0.5;
	let wz = (f32(v) + 0.5) * 0.5;
	let count = u32(params.origin.z);
	var best = vec4f(0.0);
	for (var i = 0u; i < count; i++) {
		let lamp = lamps[i];
		let dx = wx - lamp.x;
		let dz = wz - lamp.z;
		let d2 = dx * dx + dz * dz;
		if (d2 < 21.16) {
			let d = sqrt(d2);
			let f = 1.0 - max(0.0, d - 0.6) * 0.25;
			let energy = lamp.w * f * f * (3.0 - 2.0 * f);
			if (energy > best.x) {
				best = vec4f(energy, energy * lamp.y, energy * (lamp.x - wx), energy * (lamp.z - wz));
			}
		}
	}
	textureStore(sheet, vec2i(id.xy), best);
}
`
		)
		return Effect.map(
			Effect.promise(() =>
				this.device.createComputePipelineAsync({
					compute: shader.stage('lampPools'),
					label: 'Lamp pools',
					layout: 'auto'
				})
			),
			built => {
				this.pipeline = Option.some(built)
				this.bind = Option.some(
					this.device.createBindGroup({
						entries: [
							{binding: 0, resource: {buffer: this.paramsBuf}},
							{binding: 1, resource: {buffer: this.lampsBuf}},
							{binding: 2, resource: this.sheet.createView()}
						],
						layout: built.getBindGroupLayout(0)
					})
				)
			}
		)
	})

	lay(
		encoder: GPUCommandEncoder,
		eye: Vec3,
		areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
		revision: number,
		night: number,
		timestampWrites: Option.Option<() => GPUComputePassTimestampWrites> = Option.none()
	) {
		if (night <= 0.6) return
		const pipeReady = Option.getOrUndefined(this.pipeline)
		const bindReady = Option.getOrUndefined(this.bind)
		if (Predicate.isUndefined(pipeReady) || Predicate.isUndefined(bindReady)) return
		const cx = Number.round(eye[0] / STEP, 0) * STEP
		const cz = Number.round(eye[2] / STEP, 0) * STEP
		if (this.x === cx && this.z === cz && this.revision === revision) return
		this.x = cx
		this.z = cz
		this.revision = revision

		const reach = HALF + 4.6
		const state = {count: 0}
		for (const area of MutableHashMap.values(areas)) {
			pipe(
				area.block,
				Option.flatMap(block => block.body.lamps),
				Option.map(lamps => {
					forRange(0, lamps.length / 4, index => {
						if (state.count >= MAX_LAMPS) return
						const i = index * 4
						const lx = f32(lamps, i) + area.origin[0]
						const lz = f32(lamps, i + 2) + area.origin[2]
						if (Math.abs(lx - cx) > reach || Math.abs(lz - cz) > reach) return
						const out = state.count * 4
						this.lamps[out] = lx
						this.lamps[Number.increment(out)] = f32(lamps, Number.increment(i)) + area.origin[1]
						this.lamps[out + 2] = lz
						this.lamps[out + 3] = f32(lamps, i + 3)
						state.count += 1
					})
				})
			)
		}
		if (state.count === 0 && !this.hasLamps) return
		this.hasLamps = state.count > 0
		this.params[0] = cx
		this.params[1] = cz
		this.params[2] = state.count
		this.params[3] = 0
		this.device.queue.writeBuffer(this.paramsBuf, 0, this.params)
		if (state.count > 0) this.device.queue.writeBuffer(this.lampsBuf, 0, this.lamps, 0, state.count * 4)
		const pass = encoder.beginComputePass(
			Option.match(timestampWrites, {onNone: Function.constUndefined, onSome: writes => ({timestampWrites: writes()})})
		)
		pass.setPipeline(pipeReady)
		pass.setBindGroup(0, bindReady)
		pass.dispatchWorkgroups(SIDE / 8, SIDE / 8, 1)
		pass.end()
	}

	destroy() {
		this.paramsBuf.destroy()
		this.lampsBuf.destroy()
	}
}

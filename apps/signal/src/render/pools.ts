// Fixed half-metre cells around the eye. Retile only on a new stretch or after crossing 16 m.
import {MutableHashMap, Number, Option, pipe} from 'effect'

import type {ResidentSlot} from './streams.ts'

import {atNum, forRange, larger} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDE = 256
const RADIUS = 4.6
const STEP = 16
const CELL = 0.5
const HALF = (SIDE * CELL) / 2

function wrap(index: number) {
	return ((index % SIDE) + SIDE) % SIDE
}

type Lamp = {readonly power: number; readonly x: number; readonly y: number; readonly z: number}

export class Pools {
	readonly sheet: GPUTexture
	private readonly sum = new Float32Array(SIDE * SIDE * 4)
	private readonly blank = new Uint16Array(SIDE * SIDE * 4)
	private readonly out = new Uint16Array(SIDE * SIDE * 4)
	private readonly bits = new Uint32Array(this.sum.buffer)
	private readonly queue: GPUQueue
	private x = 0
	private z = 0
	private revision = -1

	constructor(device: GPUDevice) {
		this.queue = device.queue
		this.sheet = device.createTexture({
			format: 'rgba16float',
			label: 'Lamp pools',
			size: [SIDE, SIDE],
			usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
		})
	}

	lay(eye: Vec3, areas: MutableHashMap.MutableHashMap<string, ResidentSlot>, revision: number) {
		const cx = Number.round(eye[0] / STEP, 0) * STEP
		const cz = Number.round(eye[2] / STEP, 0) * STEP
		if (this.x === cx && this.z === cz && this.revision === revision) return
		this.x = cx
		this.z = cz
		this.revision = revision
		this.out.set(this.blank)
		this.sum.set(this.blank)
		for (const area of MutableHashMap.values(areas)) {
			pipe(
				area.block,
				Option.flatMap(block => block.body.lamps),
				Option.map(lamps => {
					forRange(0, lamps.length / 4, index => {
						const i = index * 4
						this.place({
							power: atNum(lamps, i + 3),
							x: atNum(lamps, i) + area.origin[0],
							y: atNum(lamps, Number.increment(i)) + area.origin[1],
							z: atNum(lamps, i + 2) + area.origin[2]
						})
					})
				})
			)
		}
		this.queue.writeTexture({texture: this.sheet}, this.out, {bytesPerRow: SIDE * 8}, [SIDE, SIDE])
	}

	// The painter truncates the significand and flushes subnormal halves to zero.
	private half(i: number) {
		const bits = atNum(this.bits, i)
		const sign = bits >= 2_147_483_648 ? 32_768 : 0
		const exponent = (Math.floor(bits / 8_388_608) % 256) - 112
		const mantissa = Math.floor(bits / 8192) % 1024
		const finite = exponent <= 0 ? 0 : exponent * 1024 + mantissa
		this.out[i] = sign + (exponent > 30 ? 31_743 : finite)
	}
	private place(lamp: Lamp) {
		if (Math.abs(lamp.x - this.x) > HALF + RADIUS || Math.abs(lamp.z - this.z) > HALF + RADIUS) return
		forRange(Math.floor((lamp.z - RADIUS) / CELL), Number.increment(Math.floor((lamp.z + RADIUS) / CELL)), v => {
			const z = (v + 0.5) * CELL
			if (z < this.z - HALF || z >= this.z + HALF) return
			forRange(Math.floor((lamp.x - RADIUS) / CELL), Number.increment(Math.floor((lamp.x + RADIUS) / CELL)), u => {
				const x = (u + 0.5) * CELL
				if (x < this.x - HALF || x >= this.x + HALF) return
				const d = Math.hypot(x - lamp.x, z - lamp.z)
				if (d >= RADIUS) return
				const f = 1 - larger(0, d - 0.6) / (RADIUS - 0.6)
				const energy = lamp.power * f * f * (3 - 2 * f)
				const i = (wrap(v) * SIDE + wrap(u)) * 4
				if (energy > atNum(this.sum, i)) {
					this.sum[i] = energy
					this.sum[Number.increment(i)] = energy * lamp.y
					this.sum[i + 2] = energy * (lamp.x - x)
					this.sum[i + 3] = energy * (lamp.z - z)
					this.half(Number.increment(i))
					this.half(i + 2)
					this.half(i + 3)
					this.half(i)
				}
			})
		})
	}
}

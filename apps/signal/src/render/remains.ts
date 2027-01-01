// One instance per wreck. Each face is torn, folded or turned in the land
// shader. Settled pieces use the same poses when a field comes back.
import {Array, Number, Option, Order, Predicate, String} from 'effect'

import {bufferOf} from './buffers.ts'
import {Held} from './meter.ts'

import type {Flat} from '#rules/math.ts'
import {FIELD} from '#rules/survey.ts'
import {HZ} from '#rules/wire.ts'
import {LAMP_DROP, FALL, TRACE} from '#rules/wreckage.ts'
import type {Scar, Wreckage} from '#rules/wreckage.ts'

const STOCK = {clay: 2, cloth: 3, earth: 6, iron: 0, plant: 5, rope: 4, sand: 7, stone: 0, wood: 1}
const CAPACITY = 192
const WORDS = 12

// A season of old heel marks cannot crowd out a crate breaking right now.
// Rebuild this order only on edits or field crossings, never per frame.
const PRIORITY = Order.combineAll([
	Order.mapInput(Number.Order, (s: Scar) => (s.length <= TRACE.chip ? 1 : 0)),
	Order.mapInput(Number.Order, (s: Scar) => -s.tick),
	Order.mapInput(String.Order, (s: Scar) => s.key)
])

export class Remains {
	private readonly device: GPUDevice
	private readonly buffer: GPUBuffer
	private readonly words = new Float32Array(CAPACITY * WORDS)
	private nearby: readonly Scar[] = []
	private known: unknown
	private i = Infinity
	private j = Infinity
	private count = 0
	constructor(device: GPUDevice) {
		this.device = device
		this.buffer = bufferOf(device, Held.Prop, GPUBufferUsage.VERTEX, this.words.byteLength)
	}
	update(world: Option.Option<Wreckage>, focus: Flat, options: {readonly calm: boolean}) {
		this.count = 0
		const wreck = Option.getOrUndefined(world)
		if (Predicate.isUndefined(wreck)) return
		const i = Math.floor(focus.x / FIELD)
		const j = Math.floor(focus.z / FIELD)
		if (i !== this.i || j !== this.j || this.known !== wreck.fields) {
			this.i = i
			this.j = j
			this.known = wreck.fields
			const list = wreck.nearby(focus.x, focus.z)
			this.nearby = list.length > CAPACITY ? Array.sort(list, PRIORITY) : list
		}
		for (const s of this.nearby) {
			if (this.count >= CAPACITY) {
				this.upload()
				return
			}
			const distance = (s.x - focus.x) ** 2 + (s.z - focus.z) ** 2
			if (distance < 34 ** 2) {
				this.write(s, distance, wreck.tick, options)
			}
		}
		this.upload()
	}
	private write(s: Scar, distance: number, tick: number, options: {readonly calm: boolean}) {
		const age = tick - s.tick
		const elapsed = options.calm ? 2 : age / HZ
		const fallen = s.material === 'rope' ? LAMP_DROP : FALL
		this.words.set(
			[
				s.x,
				s.y,
				s.z,
				STOCK[s.material],
				s.ground,
				s.angle,
				s.length,
				elapsed,
				options.calm ? 1 : age / fallen,
				s.fire > 0 ? 1 : 0,
				s.tick % 4093,
				1 - distance / 34 ** 2
			],
			this.count * WORDS
		)
		this.count = Number.increment(this.count)
	}
	private upload() {
		if (this.count > 0) this.device.queue.writeBuffer(this.buffer, 0, this.words, 0, this.count * WORDS)
	}
	draw(pass: GPURenderPassEncoder, program: GPURenderPipeline) {
		if (this.count === 0) return
		pass.setPipeline(program)
		pass.setVertexBuffer(0, this.buffer)
		pass.draw(36 * 6, this.count)
	}
}

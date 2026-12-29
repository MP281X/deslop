import type {Option} from 'effect'
import {Array, Effect, Exit, Function, Number, Predicate, pipe} from 'effect'

import {f64, forRange, larger, smaller, u32} from '#rules/math.ts'

const PASS_COUNT = 15
const STAGING_SLOTS = 2
// Logical bucket for each hardware pass (0 shadow, 1 probes, 2 reflection, 3 main, 4 post).
const PASS_BUCKET: readonly number[] = [0, 0, 0, 1, 1, 1, 1, 1, 2, 3, 4, 4, 4, 3, 4]

// The graphics chip's own times: per-pass begin and end for each picture, read back in small double-buffered batches
// so benchmark stops and Scope windows see exact hardware pass durations without stalling or skipping batches.
export const CLOCK_PICTURES = 16
const QUERIES_PER_PICTURE = PASS_COUNT * 2
const TOTAL_QUERIES = CLOCK_PICTURES * QUERIES_PER_PICTURE
const BYTES = TOTAL_QUERIES * 8

export const GpuPass = {
	Air: 4,
	DistanceDraft: 10,
	DistanceOutline: 11,
	LagoonBloom: 14,
	LagoonScene: 13,
	LampCubes: 6,
	LightRoom: 7,
	Main: 9,
	Mirror: 8,
	MovingShadow: 2,
	Pools: 5,
	Skin: 3,
	Stamp: 12,
	SunHeight: 1,
	SunShade: 0
} as const

export type PassTimings = {
	readonly main: Float64Array
	readonly post: Float64Array
	readonly probes: Float64Array
	readonly reflection: Float64Array
	readonly shadow: Float64Array
}

export type ChipBatch = {
	readonly count: number
	// Monotonic fence epoch captured when the batch was submitted; stops ignore stale epochs.
	readonly epoch: number
	// Interleaved [begin, end] in milliseconds for each picture.
	readonly frame: Float64Array
	readonly passes: PassTimings
}

// One resolved batch of hardware timestamps.
export type Times = (batch: Effect.Effect<Option.Option<ChipBatch>>) => void

function timestampMs(words: Uint32Array, queryIndex: number) {
	const base = queryIndex * 2
	return (u32(words, Number.increment(base)) * 2 ** 32 + u32(words, base)) / 1e6
}

function hasBit(mask: number, bit: number) {
	return Math.floor(mask / 2 ** bit) % 2 === 1
}

function setBit(mask: number, bit: number) {
	return hasBit(mask, bit) ? mask : mask + 2 ** bit
}

// Pure decoder for resolved GPU timestamp query words and per-frame written-pass masks.
export function decodeChipBatch(words: Uint32Array, masks: Uint32Array, count: number, epoch = 0): ChipBatch {
	const frame = new Float64Array(count * 2)
	const shadow = new Float64Array(count)
	const probes = new Float64Array(count)
	const reflection = new Float64Array(count)
	const main = new Float64Array(count)
	const post = new Float64Array(count)
	const buckets = [shadow, probes, reflection, main, post] as const

	forRange(0, count, pic => {
		const mask = u32(masks, pic)
		const base = pic * QUERIES_PER_PICTURE
		const bounds = {end: -Infinity, start: Infinity}
		forRange(0, PASS_COUNT, pass => {
			if (!hasBit(mask, pass)) return
			const q = base + pass * 2
			const begin = timestampMs(words, q)
			const end = timestampMs(words, Number.increment(q))
			const bucket = buckets[PASS_BUCKET[pass] ?? 3]
			if (Predicate.isNotUndefined(bucket)) bucket[pic] = f64(bucket, pic) + larger(0, end - begin)
			bounds.start = begin > 0 ? smaller(bounds.start, begin) : bounds.start
			bounds.end = end > 0 ? larger(bounds.end, end) : bounds.end
		})
		frame[pic * 2] = bounds.start < Infinity ? bounds.start : 0
		frame[Number.increment(pic * 2)] = bounds.end > -Infinity ? bounds.end : 0
	})

	return {count, epoch, frame, passes: {main, post, probes, reflection, shadow}}
}

export class ChipClock {
	private readonly marks: GPUQuerySet
	private readonly resolved: GPUBuffer
	private readonly copies: readonly GPUBuffer[]
	private readonly busy: boolean[]
	private readonly masks = new Uint32Array(CLOCK_PICTURES)
	private readonly tell: Times
	private epoch = 0
	private nth = 0
	private slot = 0

	constructor(device: GPUDevice, tell: Times) {
		this.tell = tell
		this.marks = device.createQuerySet({count: TOTAL_QUERIES, type: 'timestamp'})
		this.resolved = device.createBuffer({size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE + GPUBufferUsage.COPY_SRC})
		this.copies = Array.makeBy(STAGING_SLOTS, () =>
			device.createBuffer({size: BYTES, usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.MAP_READ})
		)
		this.busy = Array.makeBy(STAGING_SLOTS, Function.constFalse)
	}

	// Advances the stop fence and discards any in-progress partial batch so GPU times never bleed across stops.
	fence() {
		this.epoch = Number.increment(this.epoch)
		this.nth = 0
		this.masks[0] = 0
		return this.epoch
	}

	// Marks both ends of one hardware pass in the current picture.
	pass(id: number) {
		this.masks[this.nth] = setBit(u32(this.masks, this.nth), id)
		const base = this.nth * QUERIES_PER_PICTURE + id * 2
		return {
			beginningOfPassWriteIndex: base,
			endOfPassWriteIndex: Number.increment(base),
			querySet: this.marks
		} satisfies GPURenderPassTimestampWrites
	}

	// Once a picture's work is written down: hands it over, and reads the batch when full.
	submit(queue: GPUQueue, encoder: GPUCommandEncoder) {
		const next = Number.increment(this.nth) % CLOCK_PICTURES
		const isFull = next === 0
		const bufIndex = this.slot
		const copy = this.copies[bufIndex]
		const canRead = isFull && Predicate.isNotUndefined(copy) && this.busy[bufIndex] !== true
		if (canRead) {
			encoder.resolveQuerySet(this.marks, 0, TOTAL_QUERIES, this.resolved, 0)
			encoder.copyBufferToBuffer(this.resolved, 0, copy, 0, BYTES)
		}
		queue.submit([encoder.finish()])
		if (canRead) {
			const snapshot = Uint32Array.from(this.masks)
			const batchEpoch = this.epoch
			this.slot = Number.increment(this.slot) % STAGING_SLOTS
			this.read(bufIndex, copy, snapshot, batchEpoch)
		}
		this.nth = next
		this.masks[this.nth] = 0
	}

	private read(bufIndex: number, copy: GPUBuffer, snapshot: Uint32Array, epoch: number) {
		this.busy[bufIndex] = true
		this.tell(
			pipe(
				Effect.promise(() => copy.mapAsync(GPUMapMode.READ)),
				Effect.map(() => {
					const batch = decodeChipBatch(new Uint32Array(copy.getMappedRange()), snapshot, CLOCK_PICTURES, epoch)
					copy.unmap()
					return batch
				}),
				Effect.ensuring(
					Effect.sync(() => {
						this.busy[bufIndex] = false
					})
				),
				// A lost device takes its times along: whoever waits for it starts the graphics anew.
				Effect.exit,
				Effect.map(Exit.getSuccess)
			)
		)
	}

	destroy() {
		this.marks.destroy()
		this.resolved.destroy()
		for (const copy of this.copies) copy.destroy()
	}
}

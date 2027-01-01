import type {Option} from 'effect'
import {Array, Effect, Exit, Number, Record, Schema, pipe} from 'effect'

import {bufferOf} from './buffers.ts'
import {Held} from './meter.ts'

import {forRange, larger, u32} from '#rules/math.ts'

// In the order they are encoded. The impression also carries the fight's strokes and what lies over the picture.
export const PASS_ORDER = {
	bloom: 10,
	cull: 6,
	gather: 12,
	glimpse: 11,
	impression: 13,
	late: 9,
	light: 1,
	movingShadow: 3,
	pyramid: 8,
	reflection: 5,
	scene: 7,
	skin: 0,
	soil: 4,
	staticShadow: 2
} as const
export type GpuPass = typeof GpuPass.Type
export const GpuPass = Schema.Literals(Array.sortWith(Record.keys(PASS_ORDER), name => PASS_ORDER[name], Number.Order))
export const GPU_PASSES = GpuPass.literals
export function eachPass<Value>(of: (name: GpuPass) => Value) {
	return Record.map(PASS_ORDER, (_, name) => of(name))
}
const PASS_COUNT = GPU_PASSES.length

// The graphics chip's own times, read back for so many pictures at once.
export const CLOCK_PICTURES = 16
const TOTAL_QUERIES = CLOCK_PICTURES * PASS_COUNT * 2
const BYTES = TOTAL_QUERIES * 8

// Milliseconds of each picture, under 0 where the pass did not run.
export type PassTimings = Readonly<Record<GpuPass, Float64Array>>

export type ChipBatch = {
	readonly count: number
	// How many fences stood before it.
	readonly epoch: number
	// Begin and end of each picture in milliseconds.
	readonly frame: Float64Array
	readonly passes: PassTimings
}

export type Times = (batch: Effect.Effect<Option.Option<ChipBatch>>) => void

// From the resolved marks, and which of them were written: one place for each pass of each picture.
export function decodeChipBatch(words: Uint32Array, ran: Uint8Array, count: number, epoch = 0): ChipBatch {
	const frame = new Float64Array(count * 2)
	const passes: PassTimings = eachPass(() => Float64Array.from(Array.replicate(-1, count)))
	function ms(query: number) {
		return (u32(words, Number.increment(query * 2)) * 2 ** 32 + u32(words, query * 2)) / 1e6
	}
	forRange(0, count, picture => {
		const spans = pipe(
			GPU_PASSES,
			Array.map(name => ({at: picture * PASS_COUNT + PASS_ORDER[name], name})),
			Array.filter(one => ran[one.at] === 1),
			Array.map(one => ({begin: ms(one.at * 2), end: ms(Number.increment(one.at * 2)), name: one.name}))
		)
		for (const one of spans) passes[one.name][picture] = larger(0, one.end - one.begin)
		// A mark of zero was never written.
		const marks = pipe(
			spans,
			Array.flatMap(one => [one.begin, one.end]),
			Array.filter(Number.isGreaterThan(0))
		)
		if (Array.isArrayNonEmpty(marks)) {
			frame.set([Array.min(marks, Number.Order), Array.max(marks, Number.Order)], picture * 2)
		}
	})
	return {count, epoch, frame, passes}
}

export class ChipClock {
	private readonly device: GPUDevice
	private readonly marks: GPUQuerySet
	private readonly resolved: GPUBuffer
	private readonly ran = new Uint8Array(CLOCK_PICTURES * PASS_COUNT)
	private readonly tell: Times
	private epoch = 0
	private nth = 0

	constructor(device: GPUDevice, tell: Times) {
		this.device = device
		this.tell = tell
		this.marks = device.createQuerySet({count: TOTAL_QUERIES, type: 'timestamp'})
		this.resolved = bufferOf(device, Held.Other, GPUBufferUsage.QUERY_RESOLVE + GPUBufferUsage.COPY_SRC, BYTES)
	}

	// Leaves the batch in progress, so that no time from before the fence is told after it.
	fence() {
		this.epoch += 1
		this.nth = 0
		this.ran.set(new Uint8Array(this.ran.length))
		return this.epoch
	}

	// Marks both ends of one hardware pass in the current picture.
	pass(name: GpuPass) {
		const at = this.nth * PASS_COUNT + PASS_ORDER[name]
		this.ran[at] = 1
		return {
			beginningOfPassWriteIndex: at * 2,
			endOfPassWriteIndex: Number.increment(at * 2),
			querySet: this.marks
		} satisfies GPURenderPassTimestampWrites
	}

	// Once a picture's work is written down: hands it over, and reads the batch when full.
	submit(encoder: GPUCommandEncoder) {
		this.nth += 1
		if (this.nth < CLOCK_PICTURES) {
			this.device.queue.submit([encoder.finish()])
			return
		}
		const copy = bufferOf(this.device, Held.Other, GPUBufferUsage.MAP_READ, BYTES)
		encoder.resolveQuerySet(this.marks, 0, TOTAL_QUERIES, this.resolved, 0)
		encoder.copyBufferToBuffer(this.resolved, 0, copy, 0, BYTES)
		this.device.queue.submit([encoder.finish()])
		this.read(copy, Uint8Array.from(this.ran), this.epoch)
		this.nth = 0
		this.ran.set(new Uint8Array(this.ran.length))
	}

	private read(copy: GPUBuffer, ran: Uint8Array, epoch: number) {
		this.tell(
			pipe(
				Effect.promise(() => copy.mapAsync(GPUMapMode.READ)),
				Effect.map(() => {
					const batch = decodeChipBatch(new Uint32Array(copy.getMappedRange()), ran, CLOCK_PICTURES, epoch)
					copy.destroy()
					return batch
				}),
				// A lost device takes its times along: whoever waits for it starts the graphics anew.
				Effect.exit,
				Effect.map(Exit.getSuccess)
			)
		)
	}
}

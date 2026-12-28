import type {Option} from 'effect'
import {Effect, Exit, Number, pipe} from 'effect'

import {u32} from '#rules/math.ts'

// The graphics chip's own times: when it began each picture and when it ended it. What the browser tells of that comes late, sometimes two pictures at once.
const PICTURES = 64
const BYTES = PICTURES * 16

// The begin and the end of each picture, in milliseconds.
export type Times = (times: Effect.Effect<Option.Option<Float64Array>>) => void

export class ChipClock {
	private readonly marks: GPUQuerySet
	private readonly resolved: GPUBuffer
	private readonly copy: GPUBuffer
	private readonly tell: Times
	private nth = 0
	private reading = false

	constructor(device: GPUDevice, tell: Times) {
		this.tell = tell
		this.marks = device.createQuerySet({count: PICTURES * 2, type: 'timestamp'})
		this.resolved = device.createBuffer({size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE + GPUBufferUsage.COPY_SRC})
		this.copy = device.createBuffer({size: BYTES, usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.MAP_READ})
	}

	// For a pass that every picture has, near its start.
	begins() {
		return {beginningOfPassWriteIndex: this.nth * 2, querySet: this.marks}
	}

	// For the last pass of a picture.
	ends() {
		return {endOfPassWriteIndex: Number.increment(this.nth * 2), querySet: this.marks}
	}

	// Once a picture's work is written down: hands it over, and reads the times when enough are together.
	submit(queue: GPUQueue, encoder: GPUCommandEncoder) {
		this.nth = Number.increment(this.nth) % PICTURES
		const isFull = this.nth === 0 && !this.reading
		if (isFull) {
			encoder.resolveQuerySet(this.marks, 0, PICTURES * 2, this.resolved, 0)
			encoder.copyBufferToBuffer(this.resolved, this.copy)
		}
		queue.submit([encoder.finish()])
		if (isFull) this.read()
	}

	private read() {
		this.reading = true
		this.tell(
			pipe(
				Effect.promise(() => this.copy.mapAsync(GPUMapMode.READ)),
				Effect.map(() => {
					// Read before it is handed back: that empties it. Nanoseconds, in two halves each.
					const words = new Uint32Array(this.copy.getMappedRange())
					const times = new Float64Array(PICTURES * 2).map(
						(_, nth) => (u32(words, Number.increment(nth * 2)) * 2 ** 32 + u32(words, nth * 2)) / 1e6
					)
					this.copy.unmap()
					return times
				}),
				Effect.ensuring(
					Effect.sync(() => {
						this.reading = false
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
		this.copy.destroy()
	}
}

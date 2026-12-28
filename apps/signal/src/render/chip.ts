// The first skinning command and the end of the colour pass bracket the
// picture. Read a batch off the drawing path, never stall a frame for it.
import {Array, BigInt, Effect, Function, Number, Option, pipe} from 'effect'

const CAPACITY = 512
const PAIR = 16

export class Chip {
	private readonly query: GPUQuerySet
	private readonly times: GPUBuffer
	private readonly results: GPUBuffer
	private count = 0
	private reading = false
	private last = 0
	ms = -1

	constructor(device: GPUDevice) {
		this.query = device.createQuerySet({count: 2, type: 'timestamp'})
		this.times = device.createBuffer({size: 256, usage: GPUBufferUsage.QUERY_RESOLVE + GPUBufferUsage.COPY_SRC})
		this.results = device.createBuffer({
			size: PAIR * CAPACITY,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.MAP_READ
		})
	}
	get start() {
		return {timestampWrites: {beginningOfPassWriteIndex: 0, querySet: this.query}}
	}
	get end() {
		return {timestampWrites: {endOfPassWriteIndex: 1, querySet: this.query}}
	}
	resolve(encoder: GPUCommandEncoder) {
		if (this.reading || this.count >= CAPACITY) return
		encoder.resolveQuerySet(this.query, 0, 2, this.times, 0)
		encoder.copyBufferToBuffer(this.times, 0, this.results, this.count * PAIR, PAIR)
		this.count += 1
	}
	sample(at: number) {
		if (this.reading || this.count === 0 || at - this.last < 1000) return Option.none<Effect.Effect<void>>()
		this.last = at
		this.reading = true
		return Option.some(
			Effect.gen({self: this}, function* () {
				if (
					Option.isNone(
						yield* Effect.option(
							Effect.tryPromise({
								catch: Function.constant('Timer unavailable'),
								try: () => this.results.mapAsync(GPUMapMode.READ)
							})
						)
					)
				) {
					// A failed map discards this batch, not all future samples.
					this.reading = false
					this.count = 0
					this.ms = -1
					return
				}
				const ticks = new BigUint64Array(this.results.getMappedRange())
				const times = pipe(
					Array.range(0, Number.decrement(this.count)),
					Array.map(
						i =>
							(Option.getOrUndefined(BigInt.toNumber((ticks[Number.increment(i * 2)] ?? 0n) - (ticks[i * 2] ?? 0n))) ??
								0) / 1e6
					),
					Array.filter(ms => ms > 0 && ms < 1000)
				)
				this.results.unmap()
				this.ms = Array.sort(times, Number.Order)[Math.floor(times.length / 2)] ?? -1
				this.count = 0
				this.reading = false
			})
		)
	}
}

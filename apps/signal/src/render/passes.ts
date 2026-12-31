// One picture's work, written down pass by pass. Each is timed and counted under its own name.
import {Option} from 'effect'

import type {ChipClock, GpuPass} from './chip-clock.ts'
import type {Meter} from './meter.ts'

export class Passes {
	readonly encoder: GPUCommandEncoder
	private readonly clock: Option.Option<ChipClock>
	private readonly device: GPUDevice
	private readonly meter: Meter

	constructor(device: GPUDevice, meter: Meter, clock: Option.Option<ChipClock>) {
		this.encoder = device.createCommandEncoder()
		this.clock = clock
		this.device = device
		this.meter = meter
	}

	private stamp(name: GpuPass) {
		return Option.match(this.clock, {onNone: () => ({}), onSome: one => ({timestampWrites: one.pass(name)})})
	}

	compute(name: GpuPass, work: (pass: GPUComputePassEncoder) => void) {
		const pass = this.encoder.beginComputePass(this.stamp(name))
		work(pass)
		pass.end()
	}

	render(name: GpuPass, onto: GPURenderPassDescriptor, work: (pass: GPURenderPassEncoder) => void) {
		const pass = this.meter.pass(this.encoder, {...onto, ...this.stamp(name)})
		work(pass)
		pass.end()
	}

	submit() {
		Option.match(this.clock, {
			onNone: () => {
				this.device.queue.submit([this.encoder.finish()])
			},
			onSome: one => {
				one.submit(this.device.queue, this.encoder)
			}
		})
	}
}

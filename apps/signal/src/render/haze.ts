// What hangs in the air: the clouds of the falls, pollen, spray and the drops a wet step throws. One program, one
// buffer, one instance for each; which of them it is follows from its place in the row.
import {Array} from 'effect'

import {Held} from './meter.ts'
import type {Tile} from './pieces.ts'
import type {Programs} from './programs.ts'
import {numbers} from './words.ts'

// The clouds of the authored falls and its lamps come first, then the pollen that is everywhere.
const POLLEN = 27
const SPRAY = 171
const DROPS = 331
export const HAZE_WGSL = numbers({drops: DROPS, pollen: POLLEN, spray: SPRAY})

export class Haze {
	// Where the falls strike: x y z and a seed for each cloud of spray.
	private readonly foam = new Float32Array((DROPS - SPRAY) * 4)
	private readonly instances: GPUBuffer
	private readonly queue: GPUQueue
	private end = SPRAY

	constructor(device: GPUDevice, steps: number) {
		this.queue = device.queue
		this.instances = device.createBuffer({
			label: Held.Prop,
			// 32 drops for each step.
			size: (DROPS + steps * 32) * 16,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
	}

	// The same wet corners that paint the foam at the foot of the falls throw the spray over it.
	gather(tiles: readonly Tile[]) {
		const at = {n: 0}
		for (const tile of tiles) {
			const room = Array.take(tile.mesh.foam, this.foam.length - at.n)
			this.foam.set(room, at.n)
			at.n += room.length
		}
		this.end = SPRAY + at.n / 4
		if (at.n > 0) this.queue.writeBuffer(this.instances, SPRAY * 16, this.foam, 0, at.n)
	}

	draw(pass: GPURenderPassEncoder, programs: Programs, options: {readonly cove: boolean}) {
		const first = options.cove ? 0 : POLLEN
		pass.setPipeline(programs.haze)
		pass.setVertexBuffer(0, this.instances)
		pass.draw(4, this.end - first, 0, first)
		pass.draw(4, this.instances.size / 16 - DROPS, 0, DROPS)
	}
}

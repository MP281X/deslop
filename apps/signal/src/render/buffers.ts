// Every buffer on the graphics chip is made here, and named for what it is held.
import {Predicate} from 'effect'

export function bufferOf(device: GPUDevice, held: string, usage: number, from: ArrayBufferView | number) {
	const bytes = Predicate.isNumber(from) ? from : from.byteLength
	// WebGPU takes whole words, and a list of triangles may end on a half one.
	const size = Math.ceil(bytes / 4) * 4
	const buffer = device.createBuffer({label: held, size, usage: usage + GPUBufferUsage.COPY_DST})
	if (Predicate.isNumber(from)) return buffer
	const last = bytes % 4
	device.queue.writeBuffer(buffer, 0, from.buffer, from.byteOffset, bytes - last)
	if (last > 0) {
		const rest = new Uint8Array(4)
		rest.set(new Uint8Array(from.buffer, from.byteOffset + bytes - last, last))
		device.queue.writeBuffer(buffer, bytes - last, rest)
	}
	return buffer
}

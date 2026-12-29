export function shape(device: GPUDevice, bytes: Uint8Array, usage: number) {
	const buffer = device.createBuffer({mappedAtCreation: true, size: Math.ceil(bytes.byteLength / 4) * 4, usage})
	new Uint8Array(buffer.getMappedRange()).set(bytes)
	buffer.unmap()
	return buffer
}

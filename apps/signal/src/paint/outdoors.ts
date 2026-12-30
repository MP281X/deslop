export function shape(device: GPUDevice, bytes: Uint8Array, usage: number, label: string) {
	const buffer = device.createBuffer({label, mappedAtCreation: true, size: Math.ceil(bytes.byteLength / 4) * 4, usage})
	new Uint8Array(buffer.getMappedRange()).set(bytes)
	buffer.unmap()
	return buffer
}

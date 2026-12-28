import {Effect} from 'effect'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'

export const program = Effect.fn('Outdoors.program')(function* (
	engine: Engine,
	spec: {
		readonly alpha?: boolean
		readonly buffers: readonly GPUVertexBufferLayout[]
		readonly code: string
		readonly fragment: string
		readonly groups: readonly GPUBindGroupLayout[]
		readonly strip?: boolean
		readonly vertex: string
	}
) {
	const device: GPUDevice = engine.device
	const module = device.createShaderModule({code: common + spec.code, label: spec.vertex})
	return yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: true, format: engine.glass.depthFormat},
			fragment: {
				entryPoint: spec.fragment,
				module,
				targets: [{format: engine.glass.format, writeMask: spec.alpha === true ? 7 : 15}]
			},
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, ...spec.groups]}),
			multisample: {alphaToCoverageEnabled: spec.alpha ?? false, count: engine.glass.samples},
			primitive: {topology: spec.strip === true ? 'triangle-strip' : 'triangle-list'},
			vertex: {buffers: [...spec.buffers], entryPoint: spec.vertex, module}
		})
	)
})

export function shape(device: GPUDevice, bytes: Uint8Array, usage: number) {
	const buffer = device.createBuffer({mappedAtCreation: true, size: Math.ceil(bytes.byteLength / 4) * 4, usage})
	new Uint8Array(buffer.getMappedRange()).set(bytes)
	buffer.unmap()
	return buffer
}

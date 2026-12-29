import {Effect} from 'effect'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import {Shader} from '#render/shader.ts'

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
	const drawn = new Shader(device, spec.vertex, common + spec.code)
	const coverage = spec.alpha === true && engine.glass.samples > 1
	const writeMask = coverage ? 7 : 15
	const target: GPUColorTargetState =
		spec.alpha === true && engine.glass.samples === 1
			? {
					blend: {
						alpha: {dstFactor: 'one', srcFactor: 'zero'},
						color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
					},
					format: engine.glass.format
				}
			: {format: engine.glass.format, writeMask}
	return yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: true, format: engine.glass.depthFormat},
			fragment: {...drawn.stage(spec.fragment), targets: [target]},
			layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, ...spec.groups]}),
			multisample: {alphaToCoverageEnabled: coverage, count: engine.glass.samples},
			primitive: {topology: spec.strip === true ? 'triangle-strip' : 'triangle-list'},
			vertex: {...drawn.stage(spec.vertex), buffers: [...spec.buffers]}
		})
	)
})

export function shape(device: GPUDevice, bytes: Uint8Array, usage: number) {
	const buffer = device.createBuffer({mappedAtCreation: true, size: Math.ceil(bytes.byteLength / 4) * 4, usage})
	new Uint8Array(buffer.getMappedRange()).set(bytes)
	buffer.unmap()
	return buffer
}

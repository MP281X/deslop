// What a program reads: how each group is laid out, and the resources in it. Both are told in the order in which the
// shader numbers them, so a number is written only there.
import {Array, Predicate, Record, Schema} from 'effect'

const KINDS = {
	compare: {sampler: {type: 'comparison'}},
	depth: {texture: {sampleType: 'depth'}},
	exact: {texture: {sampleType: 'unfilterable-float'}},
	numbers: {buffer: {}},
	picture: {texture: {}},
	rows: {buffer: {type: 'read-only-storage'}},
	sampler: {sampler: {}},
	slice: {buffer: {hasDynamicOffset: true}},
	whole: {texture: {sampleType: 'uint'}},
	written: {buffer: {type: 'storage'}}
} as const satisfies Record<string, Partial<GPUBindGroupLayoutEntry>>
const Kind = Schema.Literals(Record.keys(KINDS))

export function layoutOf(
	device: GPUDevice,
	kinds: readonly (typeof Kind.Type)[],
	visibility: number = GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT
) {
	return device.createBindGroupLayout({
		entries: Array.map(kinds, (kind, binding) => ({...KINDS[kind], binding, visibility}))
	})
}

export type Resource = GPUBuffer | GPUBufferBinding | GPUSampler | GPUTexture | GPUTextureView

function bound(resource: Resource) {
	if (Predicate.hasProperty(resource, 'createView')) return resource.createView()
	return Predicate.hasProperty(resource, 'mapAsync') ? {buffer: resource} : resource
}

export function groupOf(device: GPUDevice, layout: GPUBindGroupLayout, resources: readonly Resource[]) {
	return device.createBindGroup({
		entries: Array.map(resources, (one, binding) => ({binding, resource: bound(one)})),
		layout
	})
}

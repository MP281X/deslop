// Decodes the Blender-authored procedural world kit into GPU buffers.
import {Array, Effect, Function, MutableHashMap, Option, Schema, pipe} from 'effect'

import {Held} from './meter.ts'

import {shape} from '#paint/outdoors.ts'
import {GlbAccessor, GlbBufferView, GlbPrimitive, openGlb} from '#rules/glb.ts'

const GroveDocument = Schema.fromJsonString(
	Schema.Struct({
		accessors: Schema.Array(GlbAccessor),
		bufferViews: Schema.Array(GlbBufferView),
		extras: Schema.Struct({names: Schema.Array(Schema.String)}),
		meshes: Schema.Tuple([Schema.Struct({primitives: Schema.Array(GlbPrimitive)})])
	})
)

type GrovePart = {
	readonly count: number
	readonly destroy: () => void
	readonly draw: (
		pass: GPURenderPassEncoder,
		instances: GPUBuffer,
		instanceCount: number,
		first: number,
		...band: [] | [near: number]
	) => void
}

const EMPTY_PART: GrovePart = {count: 0, destroy: Function.constVoid, draw: Function.constVoid}

export type GroveMeshData = {
	readonly count: number
	readonly indices: Uint8Array<ArrayBuffer>
	readonly name: string
	readonly vertices: Uint8Array<ArrayBuffer>
}

export const readGrove = Effect.fn('Grove.readGrove')(function* (bytes: ArrayBuffer) {
	const glb = openGlb(bytes)
	const doc = yield* Schema.decodeEffect(GroveDocument)(glb.json)
	const reader = glb.reader(doc)
	return yield* Effect.all(
		Array.map(doc.meshes[0].primitives, (primitive, i) =>
			Effect.map(
				reader.part(primitive),
				mesh => ({...mesh, name: doc.extras.names[i] ?? `part_${i}`}) satisfies GroveMeshData
			)
		),
		{concurrency: 'unbounded'}
	)
})

export function uploadGrove(device: GPUDevice, parts: readonly GroveMeshData[]) {
	const uploaded = MutableHashMap.empty<string, GrovePart>()
	const all = Array.map(parts, part => {
		const vertices = shape(device, part.vertices, GPUBufferUsage.VERTEX, Held.Prop)
		const indices = shape(device, part.indices, GPUBufferUsage.INDEX, Held.Prop)
		const built: GrovePart = {
			count: part.count,
			destroy() {
				vertices.destroy()
				indices.destroy()
			},
			draw(pass, instances, instanceCount, first, near = instanceCount) {
				if (instanceCount <= 0) return
				pass.setVertexBuffer(0, vertices)
				pass.setVertexBuffer(1, instances)
				pass.setIndexBuffer(indices, 'uint16')
				// KHR index accessor covers the full mesh. A second run in its
				// view shares those vertices for the outer prop band.
				const far = part.indices.byteLength / 2 - part.count
				const full = far > 0 ? near : instanceCount
				if (full > 0) pass.drawIndexed(part.count, full, 0, 0, first)
				if (full < instanceCount) pass.drawIndexed(far, instanceCount - full, part.count, 0, first + full)
			}
		}
		MutableHashMap.set(uploaded, part.name, built)
		return built
	})
	function get(name: string) {
		return pipe(
			uploaded,
			MutableHashMap.get(name),
			Option.getOrElse(() => EMPTY_PART)
		)
	}
	return {
		abbey: get('abbey'),
		altar: get('altar'),
		arcade: get('arcade'),
		arch: get('arch'),
		bed: get('bed'),
		birchLeaf: get('birch_leaf'),
		birchWood: get('birch_wood'),
		buttress: get('buttress'),
		cantilever: get('cantilever'),
		chalet: get('chalet'),
		column: get('column'),
		destroy() {
			for (const part of all) part.destroy()
		},
		lantern: get('lantern'),
		oakFar: get('oak_far'),
		oakLeaf: get('oak_leaf'),
		oakWood: get('oak_wood'),
		orchardLeaf: get('orchard_leaf'),
		orchardWood: get('orchard_wood'),
		pier: get('pier'),
		pineLeaf: get('pine_leaf'),
		pineWood: get('pine_wood'),
		ring: get('ring'),
		rockA: get('rock_a'),
		rockB: get('rock_b'),
		ruin: get('ruin'),
		stele: get('stele'),
		strata: get('strata'),
		talus: get('talus'),
		tower: get('tower'),
		vigil: get('vigil')
	}
}

export type GroveKit = ReturnType<typeof uploadGrove>

// Decodes the Blender-authored procedural world kit into GPU buffers.
import {Array, Effect, Function, MutableHashMap, Option, Schema, pipe} from 'effect'

import {extent} from './bounds.ts'
import {Held} from './meter.ts'
import {propBuckets} from './props.ts'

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
	readonly bind: (pass: GPURenderPassEncoder) => void
	readonly count: number
	readonly destroy: () => void
	readonly far: number
}
const EMPTY_PART: GrovePart = {bind: Function.constVoid, count: 0, destroy: Function.constVoid, far: 0}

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
			bind(pass) {
				pass.setVertexBuffer(0, vertices)
				pass.setIndexBuffer(indices, 'uint16')
			},
			count: part.count,
			destroy() {
				vertices.destroy()
				indices.destroy()
			},
			far: part.indices.byteLength / 2 - part.count
		}
		MutableHashMap.set(uploaded, part.name, built)
		return built
	})

	return {
		bounds: Array.map(propBuckets(Function.constVoid).all, p =>
			extent(
				...Array.flatMap(parts, part =>
					part.name === p.mesh || part.name === p.leaf || part.name === p.far ? [part.vertices] : []
				)
			)
		),
		destroy() {
			for (const part of all) part.destroy()
		},
		get(name: string) {
			return pipe(
				uploaded,
				MutableHashMap.get(name),
				Option.getOrElse(() => EMPTY_PART)
			)
		}
	}
}

export type GroveKit = ReturnType<typeof uploadGrove>

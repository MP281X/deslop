// Decodes the Blender-authored procedural world kit into GPU buffers.
import {Array, Effect, Function, Record, Schema} from 'effect'

import {extent} from './bounds.ts'
import {bufferOf} from './buffers.ts'
import {Held} from './meter.ts'
import {PARTS} from './props.ts'

import {GlbAccessor, GlbBufferView, GlbPrimitive, openGlb} from '#rules/glb.ts'

const GroveDocument = Schema.fromJsonString(
	Schema.Struct({
		accessors: Schema.Array(GlbAccessor),
		bufferViews: Schema.Array(GlbBufferView),
		extras: Schema.Struct({names: Schema.Array(Schema.String)}),
		meshes: Schema.Tuple([Schema.Struct({primitives: Schema.Array(GlbPrimitive)})])
	})
)

export type GrovePart = {
	readonly bind: (pass: GPURenderPassEncoder) => void
	readonly count: number
	readonly far: number
}
const EMPTY_PART: GrovePart = {bind: Function.constVoid, count: 0, far: 0}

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
	const uploaded = Record.fromIterableWith(parts, part => {
		const vertices = bufferOf(device, Held.Prop, GPUBufferUsage.VERTEX, part.vertices)
		const indices = bufferOf(device, Held.Prop, GPUBufferUsage.INDEX, part.indices)
		const built = {
			bind(pass) {
				pass.setVertexBuffer(0, vertices)
				pass.setIndexBuffer(indices, 'uint16')
			},
			count: part.count,
			far: part.indices.byteLength / 2 - part.count
		} satisfies GrovePart
		return [part.name, built]
	})

	return {
		bounds: Array.map(PARTS, p =>
			extent(
				...Array.flatMap(parts, part =>
					part.name === p.name || part.name === p.leaf || part.name === p.far ? [part.vertices] : []
				)
			)
		),
		get: (name: string) => uploaded[name] ?? EMPTY_PART
	}
}

export type GroveKit = ReturnType<typeof uploadGrove>

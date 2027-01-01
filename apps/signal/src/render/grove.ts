// Decodes the Blender-authored procedural world kit into GPU buffers.
import {Array, Effect, Function, Record, Schema, pipe} from 'effect'

import {extent} from './bounds.ts'
import {bufferOf} from './buffers.ts'
import {Held} from './meter.ts'
import {jar} from './pottery.ts'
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

type GrovePart = {readonly bind: (pass: GPURenderPassEncoder) => void; readonly count: number; readonly far: number}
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

export const uploadGrove = Effect.fnUntraced(function* (device: GPUDevice, meshes: readonly GroveMeshData[]) {
	const parts = [...meshes, jar()]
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
	const lost = pipe(
		PARTS,
		Array.flatMap(p => [p.name, p.leaf, p.far]),
		Array.difference(['', ...Record.keys(uploaded)])
	)
	if (Array.isReadonlyArrayNonEmpty(lost)) return yield* Effect.die(`The kit has no mesh called ${lost[0]}`)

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
})

export type GroveKit = Effect.Success<ReturnType<typeof uploadGrove>>

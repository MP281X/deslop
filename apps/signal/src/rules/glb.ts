// Shared decoder for single-buffer KHR_mesh_quantization GLB parcels written by Blender generators.
import {Array, Effect, Schema, pipe} from 'effect'

const N = Schema.Finite

export class GlbPrimitive extends Schema.Class<GlbPrimitive, {readonly brand: unique symbol}>('Signal/GlbPrimitive')({
	attributes: Schema.Struct({POSITION: N}),
	indices: N
}) {}

export class GlbAccessor extends Schema.Class<GlbAccessor, {readonly brand: unique symbol}>('Signal/GlbAccessor')({
	bufferView: N,
	count: N
}) {}

export class GlbBufferView extends Schema.Class<GlbBufferView, {readonly brand: unique symbol}>('Signal/GlbBufferView')(
	{byteLength: N, byteOffset: N}
) {}

export type GlbMeshHeader = {readonly accessors: readonly GlbAccessor[]; readonly bufferViews: readonly GlbBufferView[]}

export function openGlb(bytes: ArrayBuffer) {
	const length = new DataView(bytes).getUint32(12, true)
	const json = new TextDecoder().decode(new Uint8Array(bytes, 20, length))
	const bodyOffset = 28 + length
	return {
		json,
		reader(doc: GlbMeshHeader) {
			const view = Effect.fnUntraced(function* (index: number) {
				const entry = yield* pipe(doc.bufferViews, Array.get(index), Effect.fromOption)
				return new Uint8Array(bytes, bodyOffset + entry.byteOffset, entry.byteLength)
			})
			return {
				part: Effect.fnUntraced(function* (primitive: GlbPrimitive) {
					const indicesAccessor = yield* pipe(doc.accessors, Array.get(primitive.indices), Effect.fromOption)
					const positionsAccessor = yield* pipe(
						doc.accessors,
						Array.get(primitive.attributes.POSITION),
						Effect.fromOption
					)
					const indices = yield* view(indicesAccessor.bufferView)
					const vertices = yield* view(positionsAccessor.bufferView)
					return {count: indicesAccessor.count, indices, vertices}
				}),
				view
			}
		}
	}
}

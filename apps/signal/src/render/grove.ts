// Decodes the Blender-authored procedural world kit (grove.bin) into GPU buffers.
import {Array, Effect, Function, MutableHashMap, Number, Option, Schema, Struct, pipe} from 'effect'

import {shape} from '#paint/outdoors.ts'

const N = Schema.Finite

class GrovePrimitive extends Schema.Class<GrovePrimitive, {readonly brand: unique symbol}>('Signal/GrovePrimitive')({
	attributes: Schema.Struct({POSITION: N}),
	indices: N
}) {}

const GroveDocument = Schema.fromJsonString(
	Schema.Struct({
		accessors: Schema.Array(Schema.Struct({bufferView: N, count: N})),
		bufferViews: Schema.Array(Schema.Struct({byteLength: N, byteOffset: N})),
		extras: Schema.Struct({names: Schema.Array(Schema.String)}),
		meshes: Schema.Tuple([Schema.Struct({primitives: Schema.Array(GrovePrimitive)})])
	})
)

const EMPTY_PART: GrovePart = {count: 0, destroy: Function.constVoid, draw: Function.constVoid, size: 0}

export type GroveMeshData = {
	readonly count: number
	readonly indices: Uint8Array<ArrayBuffer>
	readonly name: string
	readonly vertices: Uint8Array<ArrayBuffer>
}

export type GrovePart = {
	readonly count: number
	readonly destroy: () => void
	readonly draw: (pass: GPURenderPassEncoder, instances: GPUBuffer, instanceCount: number) => void
	readonly size: number
}

export const readGrove = Effect.fn('Grove.readGrove')(function* (bytes: ArrayBuffer) {
	const length = new DataView(bytes).getUint32(12, true)
	const doc = yield* Schema.decodeEffect(GroveDocument)(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
	const view = Effect.fnUntraced(function* (index: number) {
		const v = yield* pipe(doc.bufferViews, Array.get(index), Effect.fromOption)
		return new Uint8Array(bytes, 28 + length + v.byteOffset, v.byteLength)
	})
	return yield* Effect.all(
		Array.map(doc.meshes[0].primitives, (primitive, i) =>
			Effect.gen(function* () {
				const indicesAccessor = yield* pipe(doc.accessors, Array.get(primitive.indices), Effect.fromOption)
				const positionsAccessor = yield* pipe(
					doc.accessors,
					Array.get(primitive.attributes.POSITION),
					Effect.fromOption
				)
				const indices = yield* view(indicesAccessor.bufferView)
				const vertices = yield* view(positionsAccessor.bufferView)
				return {
					count: indicesAccessor.count,
					indices,
					name: doc.extras.names[i] ?? `part_${i}`,
					vertices
				} satisfies GroveMeshData
			})
		),
		{concurrency: 'unbounded'}
	)
})

export function uploadGrove(device: GPUDevice, parts: readonly GroveMeshData[]) {
	const uploaded = MutableHashMap.empty<string, GrovePart>()
	const all = Array.map(parts, part => {
		const vertices = shape(device, part.vertices, GPUBufferUsage.VERTEX)
		const indices = shape(device, part.indices, GPUBufferUsage.INDEX)
		const built: GrovePart = {
			count: part.count,
			destroy() {
				vertices.destroy()
				indices.destroy()
			},
			draw(pass, instances, instanceCount) {
				if (instanceCount <= 0) return
				pass.setVertexBuffer(0, vertices)
				pass.setVertexBuffer(1, instances)
				pass.setIndexBuffer(indices, 'uint16')
				pass.drawIndexed(part.count, instanceCount)
			},
			size: vertices.size + indices.size
		}
		MutableHashMap.set(uploaded, part.name, built)
		return built
	})
	const bytes = Number.sumAll(Array.map(all, Struct.get('size')))
	function get(name: string) {
		return pipe(
			uploaded,
			MutableHashMap.get(name),
			Option.getOrElse(() => EMPTY_PART)
		)
	}
	return {
		bytes,
		column: get('column'),
		destroy() {
			for (const part of all) part.destroy()
		},
		lantern: get('lantern'),
		oakLeaf: get('oak_leaf'),
		oakWood: get('oak_wood'),
		orchardLeaf: get('orchard_leaf'),
		orchardWood: get('orchard_wood'),
		pineLeaf: get('pine_leaf'),
		pineWood: get('pine_wood'),
		rockA: get('rock_a'),
		rockB: get('rock_b'),
		ruin: get('ruin'),
		timber: get('timber')
	}
}

export type GroveKit = ReturnType<typeof uploadGrove>

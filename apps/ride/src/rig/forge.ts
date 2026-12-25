// The forge's files: per hard part its corners, normals, paint, shade, worn edges and pen strokes, made once in Blender by tools of ours.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Schema, Tuple, pipe} from 'effect'

import {forRange, hyp3} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {onSheet} from '#shape/carve.ts'
import type {Pile} from '#shape/pile.ts'

const SMALL = 8000
const LINE = 14

// Per part: where it starts, how many triangles and how many strokes.
const Header = Schema.fromJsonString(
	Schema.Record(Schema.String, Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]))
)

export type Part = {
	// Its outer corners, few enough to ask in every picture.
	readonly corners: readonly Vec3[]
	readonly pour: (pile: Pile) => void
}

function three(list: ArrayLike<number>, at: number, size = 1) {
	return [(list[at] ?? 0) / size, (list[Number.increment(at)] ?? 0) / size, (list[at + 2] ?? 0) / size] satisfies Vec3
}

// Each part by its name.
export type Forged<Name extends string> = (name: Name) => Part

export function forged<Name extends string>(bytes: ArrayBuffer, names: readonly Name[]): Forged<Name> {
	const size = new DataView(bytes).getUint32(0, true)
	const header = Option.getOrUndefined(
		Schema.decodeOption(Header)(new TextDecoder().decode(new Uint8Array(bytes, 4, size)))
	)
	if (Predicate.isUndefined(header)) throw new RangeError('The forged figures cannot be read')
	const byName = pipe(
		names,
		Array.map(name => {
			const [from, faces, lines] = header[name] ?? [0, 0, 0]
			const start = 4 + size + from
			const strokes = new Float32Array(bytes, start, lines * LINE)
			const points = new Int16Array(bytes, start + strokes.byteLength, faces * 9)
			const paint = new Int16Array(bytes, points.byteOffset + points.byteLength, faces * 6)
			const ways = new Int8Array(bytes, paint.byteOffset + paint.byteLength, faces * 3)
			const tints = new Uint8Array(bytes, ways.byteOffset + ways.byteLength, faces * 9)
			const edges = new Uint8Array(bytes, tints.byteOffset + tints.byteLength, faces)
			// Of the corners in one small cube only the outermost stays.
			const kept = MutableHashMap.empty<string, Vec3>()
			forRange(0, points.length, 3, i => {
				const p = three(points, i, SMALL)
				const key = pipe(
					p,
					Array.map(v => `${Number.round(v / 0.07, 0)}`),
					Array.join(',')
				)
				if (
					kept.pipe(
						MutableHashMap.get(key),
						Option.match({
							onNone: Function.constTrue,
							onSome: other => hyp3(p[0], p[1], p[2]) > hyp3(other[0], other[1], other[2])
						})
					)
				) {
					MutableHashMap.set(kept, key, p)
				}
			})
			return Tuple.make(name, {
				corners: Array.fromIterable(MutableHashMap.values(kept)),
				pour: pile => {
					forRange(0, faces * 3, 1, i => {
						const face = Math.floor(i / 3)
						pile.flat.put({
							edge: edges[face] ?? 0,
							hang: pile.hang,
							n: three(ways, face * 3, 127),
							p: three(points, i * 3, SMALL),
							sd: 0.35,
							tint: three(tints, i * 3, 200),
							uv: onSheet((paint[i * 2] ?? 0) / SMALL, (paint[Number.increment(i * 2)] ?? 0) / SMALL)
						})
					})
					forRange(0, strokes.length, LINE, i => {
						pile.line(
							three(strokes, i),
							three(strokes, i + 3),
							three(strokes, i + 6),
							three(strokes, i + 9),
							// The pen is a little broader here than in Blender.
							(strokes[i + 13] ?? 1) * 1.25,
							strokes[i + 12]
						)
					})
				}
			} satisfies Part)
		}),
		MutableHashMap.fromIterable
	)
	// A name the file does not have is a part with nothing in it.
	return name =>
		byName.pipe(
			MutableHashMap.get(name),
			Option.getOrElse(() => ({corners: [], pour: Function.constVoid}) satisfies Part)
		)
}

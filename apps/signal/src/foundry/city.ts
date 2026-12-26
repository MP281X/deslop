// The city as its builder packed it: one file of number lists behind a short table of contents. Neighbouring numbers are
// alike, so each is kept as its difference from the one before.
import {Effect, Number, Schema, Tuple} from 'effect'

import {forRange} from '#rules/math.ts'

type Head = typeof Head.Type
const Head = Schema.fromJsonString(
	Schema.Struct({
		glow: Schema.Tuple([Schema.Finite, Schema.Finite]),
		// What hangs from the yoke, and the great wheel.
		hoist: Schema.Struct({at: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]), yaw: Schema.Finite}),
		lamps: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])),
		// The kind, the first byte and the length of each list.
		lists: Schema.Record(Schema.String, Schema.Tuple([Schema.String, Schema.Int, Schema.Int])),
		// First index and count, then the middle and the radius of what they draw.
		parts: Schema.Array(
			Schema.Tuple([Schema.Int, Schema.Int, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])
		),
		// Which plate lies in which layer of its sheet.
		plates: Schema.Array(Schema.Int),
		// Pixels, then the corner and the size of the ground they cover.
		probe: Schema.Tuple([Schema.Int, Schema.Int, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
		scale: Schema.Finite,
		shift: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
		wheel: Schema.Struct({at: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]), yaw: Schema.Finite})
	})
)

type Numbers = Float32Array | Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array

// Each number counts from the one `width` places before it.
function summed<T extends Numbers>(list: T, width: number) {
	forRange(width, list.length, index => {
		// oxlint-disable-next-line eslint/no-param-reassign -- In place: these lists hold millions of numbers.
		list[index] = (list[index] ?? 0) + (list[index - width] ?? 0)
	})
	return list
}

export type City = Effect.Success<ReturnType<typeof readCity>>

export const readCity = Effect.fn('City.readCity')(function* (file: ArrayBuffer) {
	const length = new DataView(file).getUint32(0, true)
	const head: Head = yield* Schema.decodeEffect(Head)(new TextDecoder().decode(new Uint8Array(file, 4, length)))
	function at(name: string) {
		const list = head.lists[name]
		return Tuple.make(file, 4 + length + (list?.[1] ?? 0), list?.[2] ?? 0)
	}
	const glowWidth = head.glow[0]
	const glowHeight = head.glow[1]
	const net = new Uint8Array(...at('net'))
	const glow = new Uint8Array(glowWidth * glowHeight * 4)
	// The light on every wall: four pictures one behind the other, each row counted from its left.
	forRange(0, 4 * glowHeight, line => {
		const row = line * glowWidth
		const to = (line % glowHeight) * glowWidth * 4 + Math.floor(line / glowHeight)
		summed(net.subarray(row, row + glowWidth), 1)
		forRange(0, glowWidth, x => {
			glow[to + x * 4] = Number.min(255, (net[row + x] ?? 0) * 4)
		})
	})
	const solids = summed(new Int16Array(...at('solidP')), 3)
	return {
		air: {
			index: new Uint16Array(...at('airI')),
			kind: new Float32Array(...at('airK')),
			light: new Float32Array(...at('airL')),
			offset: new Float32Array(...at('airO')),
			place: new Float32Array(...at('airP')),
			uv: new Float32Array(...at('airU'))
		},
		glow,
		head,
		probe: new Uint8Array(...at('probe')),
		solids: {
			index: summed(new Uint32Array(...at('solidI')), 1),
			position: Float32Array.from(
				solids,
				(value, index) => (value / 32_767) * head.scale + (head.shift[index % 3] ?? 0)
			)
		},
		stone: {
			how: new Uint8Array(...at('how')),
			index: summed(new Uint32Array(...at('index')), 1),
			net: summed(new Uint16Array(...at('luv')), 2),
			normal: summed(new Int8Array(...at('nor')), 4),
			place: summed(new Int16Array(...at('pos')), 4),
			rim: summed(new Uint16Array(...at('rim')), 4),
			uv: Float32Array.from(summed(new Int32Array(...at('uv')), 2), value => value / 8192)
		}
	}
})

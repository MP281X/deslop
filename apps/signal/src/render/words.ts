// What the page and the shaders share. One list of names gives the WGSL struct, its size and the place of each name, so
// no position is ever written by hand.
import {Array, Predicate, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

// Words a value starts on a multiple of, and words it fills, by the rules of a uniform buffer.
const KINDS = {
	f32: {align: 1, words: 1},
	mat4x4f: {align: 4, words: 16},
	vec2f: {align: 2, words: 2},
	vec3f: {align: 4, words: 3},
	vec4f: {align: 4, words: 4},
	vec4u: {align: 4, words: 4}
} as const
export type Kind = typeof Kind.Type
export const Kind = Schema.Literals(Record.keys(KINDS))
export type Item = Kind | {readonly name: string; readonly words: number}
// One value, or a row of them.
export type Field = Kind | readonly [of: Item, count: number]

function measured(field: Field) {
	const [of, count] = Predicate.isString(field) ? [field, 1] : field
	const kind = Predicate.isString(of) ? {...KINDS[of], name: of} : {...of, align: 4}
	return {
		align: kind.align,
		type: Predicate.isString(field) ? kind.name : `array<${kind.name},${count}>`,
		words: kind.words * count
	}
}

export function shared<Name extends string>(name: string, fields: Readonly<Record<Name, Field>>) {
	const [end, places] = Array.mapAccum(Record.toEntries<string, Field>(fields), 0, (at, entry) => {
		const kind = measured(entry[1])
		const start = Math.ceil(at / kind.align) * kind.align
		return Tuple.make(start + kind.words, {...kind, key: entry[0], start})
	})
	const at = Record.fromIterableBy(places, Struct.get('key'))
	return {
		name,
		// Every name as its own part of these words, to write into.
		open: (all: Float32Array<ArrayBuffer>) =>
			Record.map(fields, (_, key) => all.subarray(at[key]?.start, (at[key]?.start ?? 0) + (at[key]?.words ?? 0))),
		wgsl: `struct ${name}{${pipe(
			places,
			Array.map(one => `${one.key}:${one.type}`),
			Array.join(',')
		)}};`,
		words: Math.ceil(end / 4) * 4
	}
}

// The same names for numbers on both sides: `const OAK=3.;`
export function numbers(names: Readonly<Record<string, number>>) {
	return pipe(
		Record.toEntries(names),
		Array.map(entry => `const ${String.toUpperCase(entry[0])}=${entry[1]}.;`),
		Array.join('')
	)
}

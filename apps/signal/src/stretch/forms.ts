// Shared block primitive mesh table unpacked once at startup from forms.bin.
import {Array, Number, Predicate} from 'effect'

import {leaves} from './leaf.ts'

import type {BlockModel, Form} from '#render/pack.ts'
import {forRange, u32} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'

export function formsOf(buffer: ArrayBuffer) {
	const source = new Parcel(buffer)
	const counts = source.words()
	const table = source.words()
	const recipes = source.words()
	const forms = Array.makeBy(u32(counts, 1), k => {
		const seed = u32(recipes, k)
		if (seed > 0) return leaves(seed)
		const v = source.floats()
		const index = source.bytes()
		return {
			edges: source.floats(),
			i: new Uint16Array(index.buffer, index.byteOffset, index.byteLength / 2),
			v
		} satisfies Form
	})
	const empty = {edges: new Float32Array(), i: new Uint16Array(), v: new Float32Array()}
	const models = Array.makeBy(u32(counts, 0), () => ({...empty, levels: Array.empty<Form & {readonly px: number}>()}))
	forRange(0, table.length / 3, entry => {
		const pos = entry * 3
		const form = forms[u32(table, Number.increment(pos))]
		const id = u32(table, pos)
		const model = models[id]
		if (Predicate.isUndefined(form) || Predicate.isUndefined(model)) return
		const px = u32(table, pos + 2)
		if (px === 0) models[id] = {...form, levels: model.levels}
		else model.levels[model.levels.length] = {...form, px}
	})
	return models satisfies readonly BlockModel[]
}

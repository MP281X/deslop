// Mesh ids are shared by every stretch. Different levels can refer to the
// same vertices, so decode the table once, not once per reference.
import {Array, Function, Option, Predicate, Number} from 'effect'

import {irons} from './irons.ts'
import {leaves} from './leaf.ts'
import type {StretchBuildResult} from './spec.ts'

import type {BlockLayer, BlockModel, Form} from '#render/pack.ts'
import {f64, forRange, u32} from '#rules/math.ts'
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

export function blocks(source: Parcel, location: {readonly street: boolean}) {
	const names = source.names()
	const rows = source.doubles()
	const actors =
		rows.byteLength === 0
			? Option.none()
			: Option.some(
					Array.map(names, (name, i) => ({name, row: rows.subarray(i * 13, i * 13 + 13), street: location.street}))
				)
	const chunks = Uint8Array.from(source.bytes()).buffer
	const instances = location.street ? source.floatsByColumn(20) : source.floats()
	const lamps = source.floats()
	const poses = source.floats()
	return {
		actors,
		chunks,
		drawing: Option.none(),
		inland: source.bytes(),
		instances,
		kind: 'block',
		lamps: Option.liftPredicate(lamps, values => values.byteLength > 0),
		poses: Option.some(poses)
	} satisfies BlockLayer
}

export function town(buffer: ArrayBuffer): StretchBuildResult {
	const source = new Parcel(buffer)
	const at = source.doubles()
	const houses = blocks(source, {street: true})
	const more = irons(houses.instances.length / 20)
	return {
		body: {
			lamps: Option.none(),
			layers: [
				{
					...houses,
					chunks: Uint32Array.from([...new Uint32Array(houses.chunks), ...Array.flatMap(more.runs, run => [...run])])
						.buffer,
					inland: Uint8Array.from([...houses.inland, ...Array.map(more.rows, Function.constant(1))]),
					instances: Float32Array.from([...houses.instances, ...Array.flatten(more.rows)])
				}
			],
			light: Option.none(),
			mid: [77, 8, 58],
			origin: [0, 0, 0],
			seaLevel: 0,
			sheets: [],
			wind: [0.84, 0.54]
		},
		extra: {line: [[f64(at, 0), f64(at, 1), f64(at, 2)]]}
	}
}

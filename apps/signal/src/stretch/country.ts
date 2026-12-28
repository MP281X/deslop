import {Array, Number, Option} from 'effect'

import {bounds, planes} from './bounds.ts'
import {grove, patches} from './grove.ts'
import type {StretchBuildResult} from './spec.ts'
import {blocks} from './town.ts'

import type {DrawCall, TerrainLayer} from '#render/streams.ts'
import {atNum} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'

const SHEETS = ['turf', 'mud', 'granite', 'sandstone', 'track', 'sand', 'basalt']
const WIDTH = 10

function terrain(source: Parcel, kind: string, origin: Vec3) {
	const rows = source.doubles()
	const calls = Array.makeBy(rows.length / WIDTH, i => {
		const j = i * WIDTH
		return {
			balls: new Float32Array(),
			c: Option.some<Vec3>([atNum(rows, j + 2), atNum(rows, j + 3), atNum(rows, j + 4)]),
			count: atNum(rows, Number.increment(j)),
			far: false,
			first: atNum(rows, j),
			from: atNum(rows, j + 8),
			owner: atNum(rows, j + 7),
			planes: new Float32Array(),
			r: atNum(rows, j + 5),
			ring: atNum(rows, j + 6),
			to: atNum(rows, j + 9),
			visible: true
		} satisfies DrawCall
	})
	if (kind === 'land') {
		const ground = grove(source)
		return {
			draws: Array.map(calls, q => ({
				...q,
				balls: bounds(ground.vertex, ground.index, q.first, q.count),
				planes: planes(ground.vertex, ground.index, q.first, q.count)
			})),
			index: Option.some(ground.index),
			kind,
			vertex: ground.vertex
		} satisfies TerrainLayer
	}
	return {draws: calls, index: Option.none(), kind, vertex: patches(source, kind, origin)} satisfies TerrainLayer
}

export function country(buffer: ArrayBuffer): StretchBuildResult {
	const source = new Parcel(buffer)
	const at = source.doubles()
	const origin: Vec3 = [atNum(at, 0), atNum(at, 1), atNum(at, 2)]

	return {
		body: {
			layers: Array.map(source.names(), kind => {
				if (kind !== 'block') return terrain(source, kind, origin)
				return blocks(source, {street: false})
			}),
			light: Option.none(),
			mid: origin,
			origin,
			seaLevel: 0,
			sheets: SHEETS,
			wind: [0.84, 0.54]
		},
		extra: {line: []}
	}
}

import {Array, Number, Option} from 'effect'

import {bounds, planes} from './bounds.ts'
import {grove, patches} from './grove.ts'
import type {StretchBuildResult} from './spec.ts'
import {blocks} from './town.ts'

import {indexFaces, noFaces} from '#render/faces.ts'
import type {DrawCall, TerrainLayer} from '#render/streams.ts'
import {f64} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Parcel} from '#rules/parcel.ts'

const SHEETS = ['turf', 'mud', 'granite', 'sandstone', 'track', 'sand', 'basalt']

function terrain(source: Parcel, kind: string, origin: Vec3) {
	const rows = source.doubles()
	const width = kind === 'land' ? 12 : 10
	const calls = Array.makeBy(rows.length / width, i => {
		const j = i * width
		return {
			balls: new Float32Array(),
			c: Option.some<Vec3>([f64(rows, j + 2), f64(rows, j + 3), f64(rows, j + 4)]),
			count: f64(rows, Number.increment(j)),
			far: false,
			first: f64(rows, j),
			from: f64(rows, j + 8),
			horizon: kind === 'land' ? f64(rows, j + 10) : 0,
			owner: f64(rows, j + 7),
			pigment: kind === 'land' ? f64(rows, j + 11) : 0,
			planes: new Float32Array(),
			r: f64(rows, j + 5),
			ring: f64(rows, j + 6),
			to: f64(rows, j + 9),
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
			faces: indexFaces(ground.vertex, ground.index, origin),
			index: Option.some(ground.index),
			kind,
			vertex: ground.vertex
		} satisfies TerrainLayer
	}
	return {
		draws: calls,
		faces: noFaces(),
		index: Option.none(),
		kind,
		vertex: patches(source, kind, origin)
	} satisfies TerrainLayer
}

export function country(buffer: ArrayBuffer): StretchBuildResult {
	const source = new Parcel(buffer)
	const at = source.doubles()
	const origin: Vec3 = [f64(at, 0), f64(at, 1), f64(at, 2)]

	return {
		body: {
			lamps: Option.none(),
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

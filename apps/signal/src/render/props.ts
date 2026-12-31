// What a field sends to the GPU: one run of stamps for each mesh of the kit.
import {Array, HashSet, Number, Option, Predicate, Record, Result, Struct, pipe} from 'effect'

import type {Extent} from './bounds.ts'
import {boundStamps} from './bounds.ts'

import type {Country} from '#rules/country.ts'
import {PARTS as WARD} from '#rules/mason.ts'
import type {PartName} from '#rules/mason.ts'
import {larger, lerp, smaller, smooth} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {STRUCTURES, structureOf} from '#rules/structures.ts'
import type {Drawn, Feature, Structure} from '#rules/structures.ts'

// The meshes no structure is made of alone: what springs between two gate columns, the rock round the Lagoon and the hoop.
const EXTRAS = ['arch', 'bed', 'ring'] as const
export function wardMesh(part: string) {
	return `ward_${part}`
}
// What grows on a part of a town or a small place is drawn with it.
const LEAVES: Partial<Record<PartName, string>> = {
	bent_pine_wood: wardMesh('bent_pine_leaf'),
	giant: wardMesh('giant_crown'),
	giant_b: wardMesh('giant_b_crown')
}
// Things inside a room are lost behind its walls long before the walls are.
const INDOORS = HashSet.fromIterable(
	Array.map(
		[
			'altar_niche',
			'anvil',
			'barrels',
			'bed',
			'bench',
			'bookcase',
			'candles',
			'cauldron',
			'cloths',
			'counter',
			'cradle',
			'crates',
			'cupboard',
			'desk',
			'gear',
			'hearth',
			'herbs',
			'lamp',
			'lattice',
			'loaves',
			'loom',
			'millstone',
			'partition',
			'rack',
			'rug',
			'sacks',
			'shelf',
			'steps',
			'table',
			'tapestry',
			'vats'
		],
		wardMesh
	)
)
// In draw order. Only what stands on its foot has a shader kind for the whole mesh.
export const PARTS = pipe(
	Record.values<string, Structure>(STRUCTURES),
	Array.flatMap(one =>
		Option.match(one.drawn, {
			onNone: () => [],
			onSome: drawn =>
				Array.map(drawn.mesh, name => ({
					casts: true,
					far: drawn.far,
					kind: drawn.shape === 'block' ? drawn.kind : 0,
					leaf: drawn.leaf,
					name,
					reach: drawn.reach,
					sort: one.sort
				}))
		})
	),
	Array.appendAll(
		Array.map(EXTRAS, name => ({
			casts: name !== 'ring',
			far: '',
			kind: 0,
			leaf: '',
			name,
			reach: Infinity,
			sort: 'stone' as const
		}))
	),
	Array.appendAll(
		Array.map(WARD.literals, part => ({
			casts: true,
			far: '',
			kind: part === 'bent_pine_wood' ? 0 : 9,
			leaf: LEAVES[part] ?? '',
			name: wardMesh(part),
			reach: HashSet.has(INDOORS, wardMesh(part)) ? 44 : Infinity,
			sort: 'building' as const
		}))
	),
	Array.dedupeWith((a, b) => a.name === b.name)
)

// Twelve words: where, the shader's kind, the size, the dice, which way it faces, the snow on it and one of its own.
const STAMPS = {
	block: (item, drawn, snow) => [
		item.solid.centre.x,
		item.solid.y0,
		item.solid.centre.z,
		drawn.kind,
		2 * item.solid.half.x,
		2 * item.solid.half.y,
		2 * item.solid.half.z,
		item.seed,
		item.solid.axes[0].x,
		item.solid.axes[0].z,
		snow,
		item.solid.polygon ? 0 : 1
	],
	boulder: (item, drawn, snow) => {
		const foot = item.solid.y0 + 1.92
		return [
			item.solid.centre.x,
			foot,
			item.solid.centre.z,
			drawn.kind,
			item.solid.half.x * 1.12,
			larger(0.55, item.solid.y1 - foot),
			item.solid.half.z * 1.12,
			item.seed,
			item.solid.axes[0].x,
			item.solid.axes[0].z,
			snow,
			1
		]
	},
	slab: (item, drawn, snow) => [
		item.solid.centre.x,
		item.solid.centre.y,
		item.solid.centre.z,
		drawn.kind,
		item.solid.half.x,
		item.solid.half.y,
		item.solid.half.z,
		item.seed,
		item.solid.axes[0].x,
		item.solid.axes[0].z,
		snow,
		0
	],
	tree: (item, drawn, snow) => {
		const x: number = item.solid.centre.x
		const z: number = item.solid.centre.z
		const foot = Number.increment(item.solid.y0)
		const height = larger(2.6, item.solid.y1 - foot)
		const angle = item.seed * 6.283185 + x * 0.17 + z * 0.23
		const spread = height * lerp(...drawn.spread, Math.abs(Math.sin(x * 1.13 + z * 0.79)))
		return [
			x,
			foot,
			z,
			drawn.kind,
			spread,
			height,
			spread * (0.86 + 0.28 * ((item.seed * 7.3) % 1)),
			item.seed,
			Math.cos(angle),
			Math.sin(angle),
			snow,
			item.solid.half.x
		]
	}
} satisfies Record<Drawn['shape'], (item: Feature, drawn: Drawn, snow: number) => readonly number[]>

export function stageField(country: Country, a: number, b: number, bounds: readonly Extent[]) {
	const field = country.field(a, b)
	const items = Array.filterMap([...field.cliffs, ...field.features], item =>
		Option.match(structureOf(item.solid).drawn, {
			onNone: () => Result.failVoid,
			onSome: drawn => Result.succeed({drawn, item})
		})
	)
	const stamps = Array.flatMap(items, one => {
		const solid: Solid = one.item.solid
		const snow = solid.polygon
			? smooth(solid.y1, ...country.map.biomeAt(solid.centre.x, solid.centre.z).snow)
			: country.map.read(solid.centre.x, solid.centre.z, 'snow')
		const own = {
			mesh: one.drawn.mesh[Math.floor(one.item.seed * one.drawn.mesh.length)] ?? one.drawn.mesh[0],
			words: STAMPS[one.drawn.shape](one.item, one.drawn, snow)
		}
		if (Option.isNone(one.item.ring)) return [own]
		// The hoop marks the pier from afar; the rope takes hold of the stone under it.
		const at = [solid.centre.x, solid.centre.y, solid.centre.z]
		const axis = solid.axes[0]
		return [own, {mesh: 'ring', words: [...at, 7, 1, 1, 1, one.item.seed, axis.x, axis.z, snow, solid.half.y + 0.36]}]
	})
	// Gate columns come in pairs, one on either side of a walkable causeway. The arch springs from their capitals.
	const arches = pipe(
		items,
		Array.filter(one => one.drawn.arched),
		Array.chunksOf(2),
		Array.map(pair => {
			const from: Solid = pair[0].item.solid
			const to: Solid = pair[1]?.item.solid ?? from
			const at = [(from.centre.x + to.centre.x) / 2, smaller(from.y1, to.y1) - 0.02, (from.centre.z + to.centre.z) / 2]
			const axis = from.axes[0]
			return {mesh: 'arch', words: [...at, 1, 1, 1, 1, pair[0].item.seed, axis.x, axis.z, 0, 0]}
		})
	)
	const built = Array.map(field.stamps, one => {
		const tree = one.part === 'bent_pine_wood'
		return {
			mesh: wardMesh(one.part),
			words: [...one.at, tree ? 4 : 9, ...one.size, one.seed, ...one.turn, 0, tree ? 0 : 1]
		}
	})
	const runs = Array.groupBy([...stamps, ...arches, ...built], Struct.get('mesh'))
	return {
		packets: Array.filterMap(PARTS, (part, index) => {
			const box = bounds[index]
			const run = runs[part.name]
			if (Predicate.isUndefined(box) || Predicate.isUndefined(run)) return Result.failVoid
			return Result.succeed({
				index,
				limit: part.reach,
				// What people built is drawn from afar, for the whole settlement at once.
				site: Option.isSome(field.site) && part.sort === 'building',
				words: boundStamps(Float32Array.from(Array.flatMap(run, Struct.get('words'))), box)
			})
		})
	}
}
export type Staging = ReturnType<typeof stageField>

// What a field sends to the GPU: one run of stamps for each mesh of the kit.
import {Array, HashSet, Number, Option, Predicate, Record, Result, Struct, pipe} from 'effect'

import type {Extent} from './bounds.ts'
import {boundStamps} from './bounds.ts'

import {climateAt} from '#rules/climate.ts'
import type {Country} from '#rules/country.ts'
import {PartName} from '#rules/mason.ts'
import {larger, lerp, smaller, smooth} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {KIND, STRUCTURES, structureOf} from '#rules/structures.ts'
import type {Drawn, Structure} from '#rules/structures.ts'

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
// No snow falls and no moss grows on what has a roof over it.
const COVERED = HashSet.union(INDOORS, HashSet.fromIterable(Array.map(['boards', 'slab'], wardMesh)))
// What people walk in by.
const ENTRANCES = HashSet.fromIterable(Array.map(['arcade', 'comb_door', 'door'], wardMesh))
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
		Array.map(PartName.literals, part => ({
			casts: true,
			far: '',
			kind: part === 'bent_pine_wood' ? 0 : KIND.built,
			leaf: LEAVES[part] ?? '',
			name: wardMesh(part),
			reach: HashSet.has(INDOORS, wardMesh(part)) ? 44 : Infinity,
			sort: 'building' as const
		}))
	),
	Array.dedupeWith((a, b) => a.name === b.name)
)

// Twelve words: where, the shader's kind, the size, the dice, which way it faces, the snow on it and one of its own.
type Stamp = {
	readonly at: readonly [number, number, number]
	readonly face: {readonly x: number; readonly z: number}
	readonly own: number
	readonly size: readonly [number, number, number]
}
const STAMPS = {
	block: solid => ({
		at: [solid.centre.x, solid.y0, solid.centre.z],
		face: solid.axes[0],
		own: solid.polygon ? 0 : 1,
		size: [2 * solid.half.x, 2 * solid.half.y, 2 * solid.half.z]
	}),
	boulder: solid => {
		const foot = solid.y0 + 1.92
		return {
			at: [solid.centre.x, foot, solid.centre.z],
			face: solid.axes[0],
			own: 1,
			size: [solid.half.x * 1.12, larger(0.55, solid.y1 - foot), solid.half.z * 1.12]
		}
	},
	slab: solid => ({
		at: [solid.centre.x, solid.centre.y, solid.centre.z],
		face: solid.axes[0],
		own: 0,
		size: [solid.half.x, solid.half.y, solid.half.z]
	}),
	tree: (solid, drawn, seed) => {
		const x: number = solid.centre.x
		const z: number = solid.centre.z
		const foot = Number.increment(solid.y0)
		const height = larger(2.6, solid.y1 - foot)
		const angle = seed * 6.283185 + x * 0.17 + z * 0.23
		const spread = height * lerp(...drawn.spread, Math.abs(Math.sin(x * 1.13 + z * 0.79)))
		return {
			at: [x, foot, z],
			face: {x: Math.cos(angle), z: Math.sin(angle)},
			own: solid.half.x,
			size: [spread, height, spread * (0.86 + 0.28 * ((seed * 7.3) % 1))]
		}
	}
} satisfies Record<Drawn['shape'], (solid: Solid, drawn: Drawn, seed: number) => Stamp>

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
		const stamp: Stamp = STAMPS[one.drawn.shape](solid, one.drawn, one.item.seed)
		const own = {
			mesh: one.drawn.mesh[Math.floor(one.item.seed * one.drawn.mesh.length)] ?? one.drawn.mesh[0],
			words: [...stamp.at, one.drawn.kind, ...stamp.size, one.item.seed, stamp.face.x, stamp.face.z, snow, stamp.own]
		}
		if (Option.isNone(one.item.ring)) return [own]
		// The hoop marks the pier from afar; the rope takes hold of the stone under it.
		const at = [solid.centre.x, solid.centre.y, solid.centre.z]
		const axis = solid.axes[0]
		return [
			own,
			{mesh: 'ring', words: [...at, KIND.ring, 1, 1, 1, one.item.seed, axis.x, axis.z, snow, solid.half.y + 0.36]}
		]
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
			return {mesh: 'arch', words: [...at, KIND.arch, 1, 1, 1, pair[0].item.seed, axis.x, axis.z, 0, 0]}
		})
	)
	const built = Array.map(field.stamps, one => {
		const tree = one.part === 'bent_pine_wood'
		const mesh = wardMesh(one.part)
		// Over 0 how much snow lies on it, under 0 how much moss. 0 is under a roof, and nothing in the open comes near it.
		const raw =
			country.map.read(one.at[0], one.at[2], 'snow') -
			smooth(climateAt(one.at[0], one.at[2], country.map.seed).root, 0, 0.6)
		// A door gives a little less light than the rest: by that the shader knows where feet go in and out.
		const glow = HashSet.has(ENTRANCES, mesh) ? 0.9 : 1
		const lit = tree ? 0 : glow
		const outside = raw < 0 ? smaller(raw, -0.02) : larger(raw, 0.02)
		const weather = HashSet.has(COVERED, mesh) && !one.outdoors ? 0 : outside
		return {mesh, words: [...one.at, tree ? KIND.pine : KIND.built, ...one.size, one.seed, ...one.turn, weather, lit]}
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

import {Array, HashSet, Number, Option, Order, Predicate, Record, Struct, pipe} from 'effect'

import type {Extent} from './bounds.ts'
import {boundStamps} from './bounds.ts'

import {BEDS} from '#rules/cliffs.ts'
import type {Country, Feature} from '#rules/country.ts'
import {PARTS} from '#rules/mason.ts'
import type {PartName} from '#rules/mason.ts'
import {smaller, smooth} from '#rules/math.ts'
import {KIT} from '#rules/sites.ts'

function scenery(order: number, mesh: string, leaf = '') {
	return {casts: true, far: '', leaf, mesh, order}
}
// Packet indices follow solid draw order. Only masonry has a shader kind per mesh.
const SCENERY = {
	arch: scenery(6, 'arch'),
	bed: scenery(7, 'bed'),
	birch: scenery(2, 'birch_wood', 'birch_leaf'),
	column: scenery(8, 'column'),
	oak: {...scenery(0, 'oak_wood', 'oak_leaf'), far: 'oak_far'},
	orchard: scenery(1, 'orchard_wood', 'orchard_leaf'),
	pine: scenery(3, 'pine_wood', 'pine_leaf'),
	ring: {...scenery(10, 'ring'), casts: false},
	rockA: scenery(4, 'rock_a'),
	rockB: scenery(5, 'rock_b'),
	ruin: scenery(9, 'ruin')
}
const ORDERED = pipe(Record.keys(SCENERY), Array.sortBy(Order.mapInput(Order.Number, key => SCENERY[key].order)))
export function wardMesh(part: string) {
	return `ward_${part}`
}
// What grows on a part is drawn with it.
const LEAVES: Partial<Record<PartName, string>> = {
	bent_pine_wood: wardMesh('bent_pine_leaf'),
	giant: wardMesh('giant_crown'),
	giant_b: wardMesh('giant_b_crown')
}
const MASONRY = [
	...Array.map([...KIT.literals, ...BEDS.literals], (mesh, k) => ({kind: 8 + k, leaf: '', mesh})),
	...Array.map(PARTS.literals, part => ({
		kind: part === 'bent_pine_wood' ? 4 : 9,
		leaf: LEAVES[part] ?? '',
		mesh: wardMesh(part)
	}))
]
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

// One contiguous run per material per field, in the same order as the draw buckets.
class Stamp {
	readonly words = Array.empty<number>()
	add(values: readonly number[]) {
		for (const word of values) this.words[this.words.length] = word
	}
}
export function propBuckets<A>(make: () => A) {
	const buckets = Record.map(SCENERY, make)
	const masonry = Array.map(MASONRY, p => ({...p, bucket: make(), casts: true, far: ''}))
	const rest = Array.map(ORDERED, key => ({...SCENERY[key], bucket: buckets[key], kind: 0}))
	return {all: [...masonry, ...rest], buckets, masonry}
}

function treeTarget(buckets: ReturnType<typeof propBuckets<Stamp>>['buckets'], name: string) {
	if (name === 'pine') return {bucket: buckets.pine, kind: 4, spreadMax: 0.9, spreadMin: 0.68}
	if (name === 'orchard') return {bucket: buckets.orchard, kind: 5, spreadMax: 0.84, spreadMin: 0.62}
	if (name === 'birch') return {bucket: buckets.birch, kind: 6, spreadMax: 1.04, spreadMin: 0.78}
	return {bucket: buckets.oak, kind: 3, spreadMax: 1.32, spreadMin: 1.02}
}

function addSolidInstance(buckets: ReturnType<typeof propBuckets<Stamp>>['buckets'], item: Feature, snow: number) {
	if (
		item.solid.name === 'oak' ||
		item.solid.name === 'orchard' ||
		item.solid.name === 'birch' ||
		item.solid.name === 'pine'
	) {
		const groundY = Number.increment(item.solid.y0)
		const height = Number.max(2.6, item.solid.y1 - groundY)
		const ang = item.seed * 6.283185 + item.solid.centre.x * 0.17 + item.solid.centre.z * 0.23
		const target = treeTarget(buckets, item.solid.name)
		const aspectHash = Math.abs(Math.sin(item.solid.centre.x * 1.13 + item.solid.centre.z * 0.79))
		const spread = height * (target.spreadMin + (target.spreadMax - target.spreadMin) * aspectHash)
		const zStretch = 0.86 + 0.28 * ((item.seed * 7.3) % 1)
		target.bucket.add([
			item.solid.centre.x,
			groundY,
			item.solid.centre.z,
			target.kind,
			spread,
			height,
			spread * zStretch,
			item.seed,
			Math.cos(ang),
			Math.sin(ang),
			snow,
			item.solid.half.x
		])
		return
	}
	const axis = item.solid.axes[0]
	if (item.solid.name === 'outcrop') {
		const groundY = item.solid.y0 + 1.92
		const height = Number.max(0.55, item.solid.y1 - groundY)
		;(item.seed < 0.5 ? buckets.rockA : buckets.rockB).add([
			item.solid.centre.x,
			groundY,
			item.solid.centre.z,
			2,
			item.solid.half.x * 1.12,
			height,
			item.solid.half.z * 1.12,
			item.seed,
			axis.x,
			axis.z,
			snow,
			1
		])
		return
	}
	const column = item.solid.name === 'column' || Option.isSome(item.ring)
	if (column || item.solid.name === 'ruin' || item.solid.name === 'causeway') {
		// The hoop marks the pier from afar; the rope takes hold of the stone under it.
		if (Option.isSome(item.ring)) {
			buckets.ring.add([
				item.solid.centre.x,
				item.solid.centre.y,
				item.solid.centre.z,
				7,
				1,
				1,
				1,
				item.seed,
				axis.x,
				axis.z,
				snow,
				item.solid.half.y + 0.36
			])
		}
		;(column ? buckets.column : buckets.ruin).add([
			item.solid.centre.x,
			item.solid.centre.y,
			item.solid.centre.z,
			2,
			item.solid.half.x,
			item.solid.half.y,
			item.solid.half.z,
			item.seed,
			axis.x,
			axis.z,
			snow,
			0
		])
	}
}

export function stageField(country: Country, a: number, b: number, bounds: readonly Extent[]) {
	const props = propBuckets(() => new Stamp())
	const parts = Record.fromIterableBy(props.masonry, Struct.get('mesh'))
	const field = country.field(a, b)
	// Gate piers come in pairs on either bank, straddling a walkable
	// causeway. The separate arch springs from the existing capitals.
	const piers = Array.filter(field.features, item => item.solid.name === 'column' && item.solid.half.x === 0.4)
	Array.forEach(piers, (pier, index) => {
		if (index % 2 !== 0) return
		const other = piers[Number.increment(index)]?.solid
		if (Predicate.isUndefined(other)) return
		const axis = pier.solid.axes[0]
		props.buckets.arch.add([
			(pier.solid.centre.x + other.centre.x) / 2,
			smaller(pier.solid.y1, other.y1) - 0.02,
			(pier.solid.centre.z + other.centre.z) / 2,
			1,
			1,
			1,
			1,
			pier.seed,
			axis.x,
			axis.z,
			0,
			0
		])
	})

	function masonryOf(item: Feature, lit: number) {
		const part = Option.getOrUndefined(Record.get(parts, item.solid.name))
		if (Predicate.isUndefined(part)) return

		part.bucket.add([
			item.solid.centre.x,
			item.solid.y0,
			item.solid.centre.z,
			part.kind,
			2 * item.solid.half.x,
			2 * item.solid.half.y,
			2 * item.solid.half.z,
			item.seed,
			item.solid.axes[0].x,
			item.solid.axes[0].z,
			item.solid.polygon
				? smooth(item.solid.y1, 53, 67)
				: country.map.read(item.solid.centre.x, item.solid.centre.z, 'snow'),
			lit
		])
	}
	for (const piece of field.cliffs) masonryOf(piece, 0)
	for (const stamp of field.stamps) {
		const part = Option.getOrUndefined(Record.get(parts, wardMesh(stamp.part)))
		part?.bucket.add([...stamp.at, part.kind, ...stamp.size, stamp.seed, ...stamp.turn, 0, part.kind === 4 ? 0 : 1])
	}
	for (const item of field.features) {
		if (Predicate.isNotUndefined(field.site) || item.solid.name === 'stele') masonryOf(item, 1)
		addSolidInstance(props.buckets, item, country.map.read(item.solid.centre.x, item.solid.centre.z, 'snow'))
	}
	const site = Predicate.isNotUndefined(field.site)
	return {
		packets: Array.flatMap(props.all, (part, index) => {
			const box = bounds[index]
			if (Predicate.isUndefined(box) || Array.isArrayEmpty(part.bucket.words)) return []
			const district = !site && part.mesh === 'stele' ? 145 : Infinity
			const outdoors = part.mesh === 'strata' || part.mesh === 'talus' ? 52 : district
			const ground = HashSet.has(INDOORS, part.mesh) ? 44 : outdoors
			return [
				{
					index,
					limit: part.mesh === 'buttress' || part.mesh === 'cantilever' ? 156 : ground,
					site: site && part.kind >= 8 && part.kind < 8 + KIT.literals.length,
					words: boundStamps(Float32Array.from(part.bucket.words), box)
				}
			]
		})
	}
}
export type Staging = ReturnType<typeof stageField>

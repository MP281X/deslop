import {Array, Number, Option, Predicate, Record, Struct} from 'effect'

import {BEDS} from '#rules/cliffs.ts'
import type {Country, Feature} from '#rules/country.ts'
import {smaller, smooth} from '#rules/math.ts'
import {KIT} from '#rules/sites.ts'

// One contiguous run per material per field, in the same order as the draw buckets.
class Stamp {
	readonly words = Array.empty<number>()
	add(values: readonly number[]) {
		for (const word of values) this.words[this.words.length] = word
	}
}
type Stamps = {
	readonly arch: Stamp
	readonly bed: Stamp
	readonly birch: Stamp
	readonly column: Stamp
	readonly oak: Stamp
	readonly orchard: Stamp
	readonly pine: Stamp
	readonly ring: Stamp
	readonly rockA: Stamp
	readonly rockB: Stamp
	readonly ruin: Stamp
}

function treeTarget(buckets: Stamps, name: string) {
	if (name === 'pine') return {bucket: buckets.pine, kind: 4, spreadMax: 0.9, spreadMin: 0.68}
	if (name === 'orchard') return {bucket: buckets.orchard, kind: 5, spreadMax: 0.84, spreadMin: 0.62}
	if (name === 'birch') return {bucket: buckets.birch, kind: 6, spreadMax: 1.04, spreadMin: 0.78}
	return {bucket: buckets.oak, kind: 3, spreadMax: 1.32, spreadMin: 1.02}
}

function addSolidInstance(buckets: Stamps, item: Feature, snow: number) {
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

export function stageField(country: Country, a: number, b: number) {
	const buckets: Stamps = {
		arch: new Stamp(),
		bed: new Stamp(),
		birch: new Stamp(),
		column: new Stamp(),
		oak: new Stamp(),
		orchard: new Stamp(),
		pine: new Stamp(),
		ring: new Stamp(),
		rockA: new Stamp(),
		rockB: new Stamp(),
		ruin: new Stamp()
	}
	const masonry = Array.map([...KIT.literals, ...BEDS.literals], (name, k) => ({
		bucket: new Stamp(),
		kind: 8 + k,

		name
	}))
	const parts = Record.fromIterableBy(masonry, Struct.get('name'))
	const allBuckets = [...Record.values(buckets), ...Array.map(masonry, Struct.get('bucket'))]
	const field = country.field(a, b)
	// Gate piers come in pairs on either bank, straddling a walkable
	// causeway. The separate arch springs from the existing capitals.
	const piers = Array.filter(field.features, item => item.solid.name === 'column' && item.solid.half.x === 0.4)
	Array.forEach(piers, (pier, index) => {
		if (index % 2 !== 0) return
		const other = piers[Number.increment(index)]?.solid
		if (Predicate.isUndefined(other)) return
		const axis = pier.solid.axes[0]
		buckets.arch.add([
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
	for (const item of field.features) {
		if (Predicate.isNotUndefined(field.site) || item.solid.name === 'stele') masonryOf(item, 1)
		addSolidInstance(buckets, item, country.map.read(item.solid.centre.x, item.solid.centre.z, 'snow'))
	}
	const site = Predicate.isNotUndefined(field.site)
	return {
		packets: Array.flatMap(allBuckets, (stamp, index) => {
			if (Array.isArrayEmpty(stamp.words)) return []
			const name = masonry[index - Record.keys(buckets).length]?.name
			const cliff = index >= Record.keys(buckets).length + KIT.literals.length
			const district = !site && name === 'stele' ? 145 : Infinity
			const ground = name === 'strata' || name === 'talus' ? 52 : district
			return [
				{
					index,
					limit: name === 'buttress' || name === 'cantilever' ? 156 : ground,
					site: site && !cliff && Predicate.isNotUndefined(name),
					words: Float32Array.from(stamp.words)
				}
			]
		})
	}
}
export type Staging = ReturnType<typeof stageField>

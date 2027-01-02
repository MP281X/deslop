// The material belongs to the thing, never to the place. A single stamp can have
// several walls (e.g. the counter and roof of a stall), or only meet blades.
import {Array, Number, pipe} from 'effect'

import {exactAtan2} from './exact.ts'
import type {Stamp} from './mason.ts'
import type {Spot} from './math.ts'
import {makeBox} from './solid.ts'
import type {Solid} from './solid.ts'
import {structureOf} from './structures.ts'
import type {Material} from './structures.ts'

export type Stock = Spot & {
	readonly canopy: boolean
	readonly hanging: boolean
	readonly key: string
	readonly lantern: boolean
	readonly length: number
	readonly material: typeof Material.Type
	readonly oil: boolean
}

// Use the very same coordinates as the GPU's instance, even after the field is evicted and surveyed anew.
export function locationOf(x: number, y: number, z: number, length = 0) {
	return `${length <= -2 ? `${length}:` : ''}${Math.fround(x)}:${Math.fround(y)}:${Math.fround(z)}`
}

function stock(at: Spot, material: Stock['material'], length = 0) {
	return {
		...at,
		canopy: false,
		hanging: false,
		key: locationOf(at.x, at.y, at.z),
		lantern: false,
		length,
		material,
		oil: false
	}
}

export function timber(tree: Solid) {
	if (tree.radius > 0 && tree.radius < 0.29 && structureOf(tree).hook === 'limb') {
		const y = Number.increment(tree.y0)
		tree.attach(stock({x: tree.centre.x, y, z: tree.centre.z}, 'plant', tree.y1 - y))
	}
}

// Only free-standing objects, never the floors, frames and walls of a building.
export function fit(solid: Solid, stamp: Stamp) {
	const structure = structureOf(solid)
	if (structure.sort !== 'stone' || structure.material === 'stone' || structure.material === 'iron') return
	const [x, y, z] = stamp.at
	if (Math.abs(x - solid.centre.x) > 0.001 || Math.abs(z - solid.centre.z) > 0.001) return
	const canopy = stamp.part === 'stall'
	solid.attach({
		...stock({x, y, z}, canopy ? 'wood' : structure.material, solid.name === 'mast' ? stamp.size[1] : 0),
		canopy,
		oil: stamp.part === 'barrels' || stamp.part === 'vats'
	})
}

function goods(stamp: Stamp, part: Stamp['part']) {
	const lantern = part === 'lamp'
	const [c, s] = stamp.turn
	const u = lantern ? 1.02 : -0.74
	const [x, y, z] = stamp.at
	return {
		...stamp,
		at: [x + c * u - s * 0.73, y + (lantern ? 1.28 : 0.985), z + s * u + c * 0.73],
		part,
		size: lantern ? [0.54, 0.8, 0.54] : [0.67, 0.88, 0.67]
	} satisfies Stamp
}
// Added after planning: no new draw from the layout dice and no collision for a walker.
export function dress(base: readonly Stamp[]) {
	const stamps = [
		...base,
		...Array.flatMap(base, item => (item.part === 'stall' ? [goods(item, 'lamp'), goods(item, 'jar')] : []))
	]
	return {
		stamps,
		targets: pipe(
			stamps,
			Array.filter(s => structureOf({name: s.part}).hanging),
			Array.map(s => {
				const [x, y, z] = s.at
				const solid = makeBox({
					a: exactAtan2(s.turn[1], s.turn[0]),
					hx: s.size[0] / 2,
					hz: s.size[2] / 2,
					name: s.part,
					stand: false,
					x,
					y0: y,
					y1: y + s.size[1],
					z
				})
				solid.attach({
					...stock({x, y, z}, structureOf(solid).material),
					hanging: true,
					lantern: s.part === 'lamp',
					oil: s.part === 'jar'
				})
				return solid
			})
		)
	}
}

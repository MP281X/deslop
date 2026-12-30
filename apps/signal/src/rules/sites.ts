// One survey per district, independent of the order the fields stream in.
import {Array, Option, Schema} from 'effect'

import type {Feature} from './country.ts'
import {exactAtan2, exactCos, exactSin} from './exact.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import {larger} from './math.ts'
import {makeBox} from './solid.ts'
import {Vec} from './vector.ts'
import type {Site, Watershed} from './watershed.ts'

export const KIT = Schema.Literals(['tower', 'chalet', 'abbey', 'pier', 'arcade', 'altar', 'stele', 'lantern', 'vigil'])
type Part = typeof KIT.Type

function hoop(site: Site, map: Watershed, sign: number) {
	const x = site.x + sign * 3.85
	const z = site.z - 1.15
	const solid = makeBox({hx: 0.31, hz: 0.31, name: 'anchor', stand: false, x, y0: site.y - 1.6, y1: site.y + 2, z})
	const out = new Vec(-sign, 0, 0)
	return {
		ring: Option.some<IronRing>({
			at: gripOn(solid, out),
			out,
			to: new Vec(site.x + sign * 1.95, map.read(site.x + sign * 1.95, z, 'bed'), z)
		}),
		seed: site.seed,
		solid
	}
}

// A clear processional axis through the middle, with buildings stepping
// round the sides. The very same foundations go to the renderer and walker.
export function buildings(site: Site, map: Watershed) {
	const features = Array.empty<Feature>()
	const yaw = site.kind === 'shrine' ? 0 : (site.seed - 0.5) * 0.32
	function put(name: Part, x: number, z: number, size: readonly [number, number, number], angle = yaw, bottom = 0) {
		const [width, height, depth] = size
		const u = site.x + x * exactCos(yaw) - z * exactSin(yaw)
		const v = site.z + x * exactSin(yaw) + z * exactCos(yaw)
		const y1 = site.y + height
		const solid = makeBox({a: angle, hx: width / 2, hz: depth / 2, name, x: u, y0: site.y + bottom, y1, z: v})
		features[features.length] = {ring: Option.none(), seed: site.seed, solid}
	}
	function lights(x: number, z: number) {
		for (const sign of [-1, 1]) put('lantern', sign * x, z, [0.9, 2.4, 0.9])
	}
	if (site.kind === 'shrine') {
		put('altar', 0, 0, [3, 0.9, 3])
		put('vigil', 0, -5.8, [2.8, 4, 2.8])
		for (const sign of [-1, 1]) {
			put('stele', sign * 3.55, -4, [2.4, 14, 2.4])
			put('stele', sign * (7 + site.seed * 2), 6, [1.55, 5 + site.seed * 4, 1.55])
		}
		put('arcade', 0, -4, [8, 16.65, 1.36], yaw, 12.65)
		lights(4, 2.45)
		lights(5.5, 10)
		// Both hoops face the approach and land beside the altar. A clean
		// throw can complete the trial without defeating the guard.
		return [...features, hoop(site, map, -1), hoop(site, map, 1)]
	}
	if (site.kind === 'aqueduct') {
		put('tower', -8, 7, [6, 21 + site.seed * 8, 6])
		for (const x of [-12, -4, 4, 12]) put('pier', x, -4, [1.8, 9, 2])
		for (const x of [-8, 0, 8]) put('arcade', x, -4, [8, 13, 2], yaw, 9)
		put('pier', 10, 7, [2, 4.4, 2])
		lights(4, 2.4)
	} else if (site.kind === 'tower') {
		put('tower', -7, -7, [6.6, 21 + site.seed * 9, 6.6])
		put('abbey', 7, -7, [5.6, 7.5, 5])
		put('pier', -8, 6, [2.1, 8, 2])
		put('pier', 8, 6, [2.1, 8, 2])
		put('stele', -11, 9, [1.6, 13, 1.6])
		lights(4, 3)
	} else {
		const house = site.kind === 'town' ? 'abbey' : 'chalet'
		put('tower', -8, -7, [5.6, 20 + site.seed * 9, 5.6])
		put(house, 7, -7, [6, 8 + site.seed * 2, 5.8], yaw - 0.15)
		put(house, 8, 5, [6.6, 6.5, 6], yaw + 0.13)
		put(house, -9, 6, [5, 5.8, 5.5], yaw - 0.24)
		lights(3.2, 2.4)
	}
	return features
}

// Footprints follow the kit's measured courses, not its bounding box.
// In particular an arch is open below its intrados and the broken nave
// can be entered through its east door; the upper roof is not a floor.
export function courses(item: Feature) {
	const s = item.solid
	function course(at: readonly [number, number], width: number, depth: number, low: number, high: number, turn = 0) {
		const axis = s.axes[0]
		const u = at[0] * s.half.x * 2
		const v = at[1] * s.half.z * 2
		return makeBox({
			a: exactAtan2(axis.z, axis.x) + turn,
			hx: width * s.half.x,
			hz: depth * s.half.z,
			name: s.name,
			x: s.centre.x + u * axis.x - v * axis.z,
			y0: s.y0 + 2 * s.half.y * low,
			y1: s.y0 + 2 * s.half.y * high,
			z: s.centre.z + u * axis.z + v * axis.x
		})
	}
	if (s.name === 'arcade') {
		return Array.makeBy(32, k => {
			const x = (k + 0.5) / 32 - 0.5
			const run = larger(0, Math.abs(x) * 8 - 0.125)
			return course([x, 0], 1 / 32 + 0.0001, 1, Math.sqrt(larger(0, 3.05 ** 2 - run ** 2)) / 4, 1)
		})
	}
	function corners(x: number, z: number, width: number, depth: number, high: number) {
		return Array.flatMap([-1, 1], a => Array.map([-1, 1], b => course([x * a, z * b], width, depth, 0, high)))
	}
	if (s.name === 'abbey') {
		return [
			course([0, 0], 0.98, 0.98, 0, 0.0675),
			...corners(2.72 / 6, 2.24 / 5, 0.6 / 6, 0.6 / 5, 0.48),
			// Fallen ashlar in the nave, in the kit's six-by-five metre frame.
			course([1.05 / 6, 0.82 / 5], 0.72 / 6, 0.56 / 5, 0.0675, 0.111, 0.4),
			course([1.52 / 6, 0.35 / 5], 0.55 / 6, 0.48 / 5, 0.0675, 0.104, -0.6),
			course([-0.85 / 6, -0.92 / 5], 0.68 / 6, 0.52 / 5, 0.0675, 0.106, 0.9),
			course([2.42 / 6, 2.38 / 5], 0.58 / 6, 0.48 / 5, 0.0675, 0.104, 0.25),
			course([-0.44, 0], 0.1, 0.96, 0.0675, 0.57),
			course([-0.44, 0], 0.1, 0.48, 0.57, 0.81),
			course([-0.44, 0], 0.1, 0.19, 0.81, 1),
			course([0, 0.438], 0.87, 0.105, 0.0675, 0.51),
			course([0, -0.438], 0.87, 0.105, 0.0675, 0.51),
			course([0.44, -0.293], 0.1, 0.305, 0.0675, 0.48),
			course([0.44, 0.293], 0.1, 0.305, 0.0675, 0.48),
			course([0.44, 0], 0.1, 0.28, 0.39, 0.78)
		]
	}
	if (s.name === 'vigil') {
		// Keep the walkable steps, trial landings and hoop sightlines in front clear.
		return [
			course([0, 0], 0.89, 0.89, 0, 0.15),
			course([0, -0.045], 0.73, 0.65, 0.15, 0.46),
			course([0, 0.066], 0.71, 0.56, 0.46, 0.66),
			course([0, 0.061], 0.32, 0.34, 0.66, 0.85),
			course([0.33, 0.368], 0.26, 0.26, 0.075, 0.29)
		]
	}
	if (s.name === 'altar') {
		return [
			course([0, 0], 1, 1, 0, 1 / 3),
			course([0, 0], 0.84, 0.84, 1 / 3, 2 / 3),
			course([0, 0], 0.69, 0.69, 2 / 3, 1)
		]
	}
	if (s.name === 'chalet') {
		return [
			course([-0.78 / 6, 2.52 / 6], 1.38 / 6, 0.56 / 6, 0, 0.24 / 7),
			course([0, 0], 0.84, 0.81, 0, 0.64),
			course([0, 0], 0.57, 0.94, 0.64, 0.82),
			course([0, 0], 0.24, 0.94, 0.82, 1)
		]
	}
	if (s.name === 'lantern') {
		return [
			course([0, 0], 0.82, 0.82, 0, 0.16),
			course([0, 0], 0.4, 0.4, 0.16, 0.57),
			course([0, 0], 0.81, 0.81, 0.57, 0.83)
		]
	}
	if (s.name === 'stele') {
		return [
			course([0, 0], 1, 1, 0, 0.06),
			course([0, 0], 0.84, 0.84, 0.06, 0.107),
			course([0, 0], 0.72, 0.72, 0.107, 0.144),
			course([0, 0], 0.62, 0.62, 0.144, 0.45),
			course([0, 0], 0.55, 0.55, 0.45, 0.916),
			course([0, 0], 0.39, 0.39, 0.916, 1)
		]
	}
	if (s.name === 'tower') {
		return [
			course([0, 2.92 / 6], 1.85 / 6, 0.55 / 6, 0, 0.21 / 17),
			...corners(2.48 / 6, 2.48 / 6, 0.96 / 6, 0.96 / 6, 2.5 / 17),
			...corners(2.38 / 6, 2.38 / 6, 0.84 / 6, 0.84 / 6, 4.7 / 17),
			course([0, 0], 0.96, 0.96, 0, 1.1 / 17),
			course([0, 0], 0.89, 0.89, 1.1 / 17, 0.15),
			course([0, 0], 0.84, 0.84, 0.15, 0.86),
			course([0, 0], 0.92, 0.92, 0.86, 0.93)
		]
	}
	return [s]
}

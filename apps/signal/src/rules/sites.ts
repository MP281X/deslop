// One survey per district, independent of the order the fields stream in.
import {Array, Option, Schema} from 'effect'

import type {Feature} from './country.ts'
import {exactAtan2, exactCos, exactSin} from './exact.ts'
import type {IronRing} from './land.ts'
import {larger} from './math.ts'
import {makeBox} from './solid.ts'
import {Vec} from './vector.ts'
import type {Site, Watershed} from './watershed.ts'

export const KIT = Schema.Literals(['tower', 'chalet', 'abbey', 'pier', 'arcade', 'altar', 'stele', 'lantern'])
type Part = typeof KIT.Type

// A clear processional axis through the middle, with buildings stepping
// round the sides. The very same foundations go to the renderer and walker.
export function buildings(site: Site, map: Watershed) {
	const features = Array.empty<Feature>()
	const yaw = (site.seed - 0.5) * 0.51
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
		for (const sign of [-1, 1]) {
			put('stele', sign * 4, -4, [2, 14, 2])
			put('stele', sign * 8, 6, [1.55, 7, 1.55])
		}
		put('arcade', 0, -4, [8, 18, 2], yaw, 14)
		lights(3.2, 1.9)
		lights(5.5, 10)
		// Two real throw targets. Landings are on opposite ends of a
		// clear run behind the altar, not on the decorative crown.
		return [
			...features,
			...Array.map([-1, 1], sign => {
				const x = site.x + sign * 10
				const z = site.z - 9
				const solid = makeBox({
					hx: 0.31,
					hz: 0.31,
					name: 'anchor',
					stand: false,
					x,
					y0: site.y - 1.6,
					y1: site.y + 2,
					z
				})
				return {
					ring: Option.some<IronRing>({
						at: new Vec(x, site.y + 2.36, z),
						out: new Vec(sign, 0, 0),
						to: new Vec(x - sign * 1.6, map.read(x - sign * 1.6, z, 'bed'), z)
					}),
					seed: site.seed,
					solid
				}
			})
		]
	}
	if (site.kind === 'aqueduct') {
		for (const x of [-12, -4, 4, 12]) put('pier', x, -4, [1.8, 9, 2])
		for (const x of [-8, 0, 8]) put('arcade', x, -4, [8, 13, 2], yaw, 9)
		put('pier', 10, 7, [2, 4.4, 2])
		lights(4, 2.4)
	} else if (site.kind === 'tower') {
		put('tower', -5, -5, [6.6, 18 + site.seed * 9, 6.6])
		put('abbey', 7, -7, [5.6, 7.5, 5])
		lights(4, 3)
	} else {
		const house = site.kind === 'town' ? 'abbey' : 'chalet'
		put('tower', -8, -7, [5.6, site.kind === 'town' ? 18 : 12, 5.6])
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
	function course(x: number, z: number, width: number, depth: number, low: number, high: number) {
		const axis = s.axes[0]
		const u = x * s.half.x * 2
		const v = z * s.half.z * 2
		return makeBox({
			a: exactAtan2(axis.z, axis.x),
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
			return course(x, 0, 1 / 32 + 0.0001, 1, Math.sqrt(larger(0, 3.05 ** 2 - run ** 2)) / 4, 1)
		})
	}
	if (s.name === 'abbey') {
		return [
			course(0, 0, 0.98, 0.98, 0, 0.0675),
			course(-0.44, 0, 0.1, 0.96, 0.0675, 0.57),
			course(-0.44, 0, 0.1, 0.48, 0.57, 0.81),
			course(-0.44, 0, 0.1, 0.19, 0.81, 1),
			course(0, 0.438, 0.87, 0.105, 0.0675, 0.51),
			course(0, -0.438, 0.87, 0.105, 0.0675, 0.51),
			course(0.44, -0.293, 0.1, 0.305, 0.0675, 0.48),
			course(0.44, 0.293, 0.1, 0.305, 0.0675, 0.48),
			course(0.44, 0, 0.1, 0.28, 0.39, 0.78)
		]
	}
	if (s.name === 'altar') {
		return [course(0, 0, 1, 1, 0, 1 / 3), course(0, 0, 0.84, 0.84, 1 / 3, 2 / 3), course(0, 0, 0.69, 0.69, 2 / 3, 1)]
	}
	if (s.name === 'chalet') {
		return [course(0, 0, 0.84, 0.81, 0, 0.64), course(0, 0, 0.57, 0.94, 0.64, 0.82), course(0, 0, 0.24, 0.94, 0.82, 1)]
	}
	if (s.name === 'lantern') {
		return [course(0, 0, 0.82, 0.82, 0, 0.16), course(0, 0, 0.4, 0.4, 0.16, 0.57), course(0, 0, 0.81, 0.81, 0.57, 0.83)]
	}
	if (s.name === 'stele') {
		return [course(0, 0, 0.97, 0.97, 0, 0.1), course(0, 0, 0.64, 0.64, 0.1, 0.89), course(0, 0, 0.85, 0.85, 0.89, 1)]
	}
	if (s.name === 'tower') {
		return [
			course(0, 0, 0.975, 0.975, 0, 0.15),
			course(0, 0, 0.84, 0.84, 0.15, 0.86),
			course(0, 0, 0.92, 0.92, 0.86, 0.93)
		]
	}
	return [s]
}

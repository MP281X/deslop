// Which chimneys smoke: those by the road whose rim can still be seen and stands under the open sky.
import {Array, MutableHashMap, Option, Order, pipe} from 'effect'

import {Clay} from './foundry-clay.ts'
import {addTo, chosen} from './foundry-faces.ts'
import {CHIMNEY_CAP, chimneyTop, chimneysOf} from './foundry-forge.ts'
import {Kit} from './foundry-kit.ts'
import type {Line} from './foundry-line.ts'
import type {Standing} from './foundry-pieces.ts'
import type {Skin} from './foundry-skin.ts'
import {distance} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The page draws no more smoke than this.
const MOST = 11
// Closer together two columns of smoke would run into one.
const APART = 6.2

type Flue = readonly [number, number, number, number]

// Every corner that is drawn, to be found by where it is.
class Corners {
	private readonly cells = MutableHashMap.empty<number, readonly Vec3[]>()

	constructor(skin: Skin) {
		const places = skin.places.plain()
		forRange(0, skin.count, index => {
			const [x = 0, y = 0, z = 0] = places.subarray(index * 3)
			addTo(this.cells, Corners.key(Math.floor(x * 2), Math.floor(z * 2)), [x, y, z])
		})
	}

	private static key(x: number, z: number) {
		return x * 4096 + z
	}

	has(at: Vec3) {
		const x = Math.floor(at[0] * 2)
		const z = Math.floor(at[2] * 2)
		return Array.some([-1, 0, 1], right =>
			Array.some([-1, 0, 1], back =>
				this.cells.pipe(
					MutableHashMap.get(Corners.key(x + right, z + back)),
					Option.exists(Array.some(corner => distance(corner, at) < 0.021))
				)
			)
		)
	}
}

function isUnder(at: Vec3, standing: Standing) {
	const scale = standing.spot.scale ?? 1
	const yaw = standing.spot.yaw ?? 0
	if (standing.spot.at[1] + 6 * scale <= at[1]) return false
	const x = at[0] - standing.spot.at[0]
	const z = at[2] - standing.spot.at[2]
	const across = Math.cos(yaw) * x - Math.sin(yaw) * z
	const before = Math.sin(yaw) * x + Math.cos(yaw) * z
	return Math.abs(across) < 4.8 * scale && before > -7.2 * scale && before < 0
}

export function fluesOf(houses: readonly Standing[], skin: Skin, line: Line) {
	const corners = new Corners(skin)
	const flues = pipe(
		houses,
		Array.flatMap(standing => {
			const kit = new Kit(new Clay(), standing.spot)
			return Array.flatMap(chimneysOf(standing.house), chimney => {
				const top = chimneyTop(chimney) + CHIMNEY_CAP[1] / 2
				const at = kit.place([chimney.x, top, chimney.z])
				return Array.countBy(
					[
						[-1, -1],
						[-1, 1],
						[1, -1],
						[1, 1]
					] as const,
					one =>
						corners.has(
							kit.place([chimney.x + (one[0] * CHIMNEY_CAP[0]) / 2, top, chimney.z + (one[1] * CHIMNEY_CAP[2]) / 2])
						)
				) >= 2 && !Array.some(houses, other => other !== standing && isUnder(at, other))
					? [[...at, (standing.spot.scale ?? 1) * 1.95] satisfies Flue]
					: []
			})
		}),
		Array.sortWith(flue => line.near(flue[0], flue[2]).away, Order.Number)
	)
	return chosen(flues, MOST, (one, flue) => Math.hypot(flue[0] - one[0], flue[2] - one[2]) <= APART)
}
